// Multi-branch replication. Every write to replicated tables is captured by a DB trigger into `changes`. Each node pulls its peers' changes
// (pull-based, authenticated with a shared key, run over your fibre/VPN link) and applies them with deterministic conflict rules:
//  - records: last-writer-wins by updated_at, with delete tombstones; users/roles/tenants/payments/comments: last-arrival-wins.
// Topology: every node lists every other node in OES_PEERS (full mesh or hub-and-spoke where the hub lists all spokes and each spoke lists the hub is NOT enough
// for spoke-to-spoke traffic, because applied changes are not re-logged). Requires NTP-synchronised clocks. Counters (stock) are NOT merged: concurrent edits to the same record resolve to the later one.
import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { query, tx } from './db.js';
import { auth, requirePerm } from './middleware.js';
const TABLES = ['tenants', 'users', 'roles', 'records', 'payments', 'record_comments'];
const keyOk = (req) => { const k = process.env.OES_REPLICATION_KEY || '', g = String(req.headers['x-oes-key'] || ''); return k.length >= 16 && g.length === k.length && timingSafeEqual(Buffer.from(k), Buffer.from(g)); };
const h = (fn) => (req, res, next) => fn(req, res).catch(next);
export const replication = Router();
replication.get('/replication/changes', h(async (req, res) => {
  if (!process.env.OES_REPLICATION_KEY) return res.status(503).json({ title: 'Replication not configured', status: 503 }); if (!keyOk(req)) return res.status(401).json({ title: 'Unauthorized', status: 401 });
  const since = Number(req.query.since) || 0, limit = Math.min(Number(req.query.limit) || 500, 1000);
  const rows = (await query('select seq,tenant_id,entity,entity_id,op,row,ts from changes where seq>$1 order by seq limit $2', [since, limit])).rows.map(r => ({ ...r, seq: Number(r.seq) }));
  res.json({ node: (await query(`select value from node_info where key='node_id'`)).rows[0]?.value, changes: rows, next: rows.length ? rows.at(-1).seq : since });
}));
replication.get('/admin/replication', auth, requirePerm('admin:replication'), h(async (q, r) => r.json({ node: (await query(`select value from node_info where key='node_id'`)).rows[0]?.value, peers: (await query('select url,cursor::text,last_ok,last_error from replication_peers')).rows, pendingLocal: Number((await query('select count(*)::int n from changes')).rows[0].n) })));
replication.post('/admin/replication/sync-now', auth, requirePerm('admin:replication'), h(async (q, r) => r.json({ results: await syncAll() })));
const COLS = {};
const cols = async (q, t) => (COLS[t] ||= (await q(`select column_name from information_schema.columns where table_schema='public' and table_name=$1`, [t])).rows.map(r => r.column_name));
async function applyOne(q, c) {
  const t = c.entity; if (!TABLES.includes(t)) return;
  if (c.op === 'delete') {
    if (t === 'records') { await q('insert into deleted_records(id,tenant_id,ts) values ($1,$2,$3) on conflict (id) do update set ts=greatest(deleted_records.ts, excluded.ts)', [c.entity_id, c.tenant_id, c.ts]); await q('delete from records where id::text=$1 and updated_at<=$2', [c.entity_id, c.ts]); }
    else await q(`delete from ${t} where id::text=$1`, [c.entity_id]); return;
  }
  const row = { ...c.row }, cs = await cols(q, t); for (const k of Object.keys(row)) if (!cs.includes(k)) delete row[k];
  if (t === 'records') {
    const tomb = (await q('select ts from deleted_records where id=$1', [c.entity_id])).rows[0]; if (tomb && new Date(tomb.ts) >= new Date(row.updated_at)) return; if (tomb) await q('delete from deleted_records where id=$1', [c.entity_id]);
    if (row.owner_id && !(await q('select 1 from users where id=$1', [row.owner_id])).rows.length) row.owner_id = null;
  }
  if (t === 'roles') { const ex = (await q('select id from roles where tenant_id=$1 and name=$2', [row.tenant_id, row.name])).rows[0]; if (ex && ex.id !== row.id) { await q('update roles set permissions=$1, own_only=$2 where id=$3', [JSON.stringify(row.permissions), row.own_only, ex.id]); return; } }
  const set = cs.filter(k => k !== 'id' && k in row).map(k => `${k}=excluded.${k}`).join(','), where = t === 'records' ? ' where records.updated_at < excluded.updated_at' : '';
  await q(`insert into ${t} select * from jsonb_populate_record(null::${t}, $1::jsonb) on conflict (id) do update set ${set}${where}`, [JSON.stringify(row)]);
}
export async function applyChanges(changes) {
  let skipped = 0;
  await tx(async ({ query: q }) => {
    await q(`select set_config('oes.applying','on',true)`);
    for (const c of changes) { await q('savepoint s'); try { await applyOne(q, c); await q('release savepoint s'); } catch { skipped++; await q('rollback to savepoint s'); } } // e.g. unique-email clash between branches: skipped, never blocks the stream
  }); return skipped;
}
export async function syncPeer(url) {
  const key = process.env.OES_REPLICATION_KEY; if (!key) return { url, error: 'OES_REPLICATION_KEY not set' };
  await query('insert into replication_peers(url) values ($1) on conflict do nothing', [url]); let applied = 0, skipped = 0;
  try {
    for (let i = 0; i < 50; i++) {
      const cur = Number((await query('select cursor from replication_peers where url=$1', [url])).rows[0].cursor), r = await fetch(`${url.replace(/\/$/, '')}/api/v1/replication/changes?since=${cur}&limit=500`, { headers: { 'x-oes-key': key } });
      if (!r.ok) throw new Error('peer responded ' + r.status); const j = await r.json(); if (!j.changes.length) break;
      skipped += await applyChanges(j.changes); applied += j.changes.length; await query('update replication_peers set cursor=$1 where url=$2', [j.next, url]); if (j.changes.length < 500) break;
    }
    await query('update replication_peers set last_ok=now(), last_error=null where url=$1', [url]); return { url, applied, skipped };
  } catch (e) { await query('update replication_peers set last_error=$1 where url=$2', [String(e.message).slice(0, 200), url]); return { url, error: e.message }; }
}
export const peers = () => (process.env.OES_PEERS || '').split(',').map(s => s.trim()).filter(Boolean);
let running = false;
export async function syncAll() { if (running) return []; running = true; try { const out = []; for (const p of peers()) out.push(await syncPeer(p)); return out; } finally { running = false; } }
export async function startReplication() {
  if (!peers().length) return; if (!process.env.OES_REPLICATION_KEY || process.env.OES_REPLICATION_KEY.length < 16) { console.warn('replication disabled: set OES_REPLICATION_KEY (16+ chars)'); return; }
  if (!(await query(`select 1 from node_info where key='backfilled'`)).rows.length) { // first run: publish existing data so new peers can catch up
    const node = (await query(`select value from node_info where key='node_id'`)).rows[0].value;
    for (const t of TABLES) await query(`insert into changes(tenant_id,entity,entity_id,op,row,origin) select ${t === 'tenants' ? 'id' : 'tenant_id'}, '${t}', id::text, 'upsert', to_jsonb(x), $1 from ${t} x`, [node]);
    await query(`insert into node_info(key,value) values ('backfilled','1')`);
  }
  const every = Number(process.env.OES_SYNC_SECONDS || 15) * 1000; syncAll().catch(() => {}); setInterval(() => syncAll().catch(() => {}), every).unref(); console.log('replication on; peers:', peers().join(', '));
}
