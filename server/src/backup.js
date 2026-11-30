// Local-first data ownership: full tenant export/import (JSON) plus scheduled backups to a local folder (NAS/USB/disk). No cloud involved.
import fs from 'node:fs';
import path from 'node:path';
import { query, tx } from './db.js';
const FORMAT = 'oes-backup-1';
export async function exportTenant(tid, { users = true } = {}) {
  const rows = async (sql) => (await query(sql, [tid])).rows;
  return { format: FORMAT, exportedAt: new Date().toISOString(), tenant: (await rows('select id, active, created_at from tenants where id=$1'))[0],
    users: users ? await rows('select id,tenant_id,email,name,role,pw,active,token_version,failed_attempts,locked_until,must_change_password,created_at from users where tenant_id=$1') : [], records: await rows('select * from records where tenant_id=$1'),
    chat: await rows('select tenant_id,scope,from_name,role,text,at from chat where tenant_id=$1'), payments: await rows('select * from payments where tenant_id=$1'),
    roles: await rows('select * from roles where tenant_id=$1'), comments: await rows('select * from record_comments where tenant_id=$1'),
    notifications: await rows('select * from notifications where tenant_id=$1'), audit: await rows('select tenant_id,at,actor,action,module,target,meta from audit where tenant_id=$1') };
}
export async function importTenant(d) {
  if (d?.format !== FORMAT || !d.tenant?.id) throw Object.assign(new Error('Not an OES backup file'), { status: 400 });
  const j = (x) => JSON.stringify(x || []), tid = d.tenant.id, counts = {};
  await tx(async ({ query: q }) => {
    await q('insert into tenants(id,active,created_at) values ($1,$2,$3) on conflict (id) do nothing', [tid, JSON.stringify(d.tenant.active), d.tenant.created_at]);
    const ins = async (name, sql, rowsArr) => { const r = await q(sql, [j(rowsArr)]); counts[name] = r.affectedRows ?? r.rowCount ?? 0; };
    await ins('users', 'insert into users select * from jsonb_populate_recordset(null::users, $1::jsonb) on conflict do nothing', (d.users || []).map(u => ({ ...u, mfa_secret: null, mfa_enabled: false, active: u.active ?? true, token_version: u.token_version ?? 0, failed_attempts: 0, must_change_password: u.must_change_password ?? false })));
    await ins('roles', 'insert into roles select * from jsonb_populate_recordset(null::roles, $1::jsonb) on conflict do nothing', d.roles);
    await ins('records', 'insert into records select * from jsonb_populate_recordset(null::records, $1::jsonb) on conflict (id) do nothing', d.records);
    await ins('comments', 'insert into record_comments select * from jsonb_populate_recordset(null::record_comments, $1::jsonb) on conflict do nothing', d.comments);
    await ins('payments', 'insert into payments select * from jsonb_populate_recordset(null::payments, $1::jsonb) on conflict do nothing', d.payments);
    await ins('notifications', 'insert into notifications select * from jsonb_populate_recordset(null::notifications, $1::jsonb) on conflict (id) do nothing', d.notifications);
    if (!(await q('select 1 from chat where tenant_id=$1 limit 1', [tid])).rows.length) await ins('chat', 'insert into chat(tenant_id,scope,from_name,role,text,at) select tenant_id,scope,from_name,role,text,at from jsonb_populate_recordset(null::chat, $1::jsonb)', d.chat);
    if (!(await q('select 1 from audit where tenant_id=$1 limit 1', [tid])).rows.length) await ins('audit', 'insert into audit(tenant_id,at,actor,action,module,target,meta) select tenant_id,at,actor,action,module,target,meta from jsonb_populate_recordset(null::audit, $1::jsonb)', d.audit);
  }); return counts;
}
export async function backupAll(dir, keep = 14) {
  fs.mkdirSync(dir, { recursive: true }); const stamp = new Date().toISOString().replace(/[:.]/g, '-'), out = [];
  for (const t of (await query('select id from tenants')).rows) { const f = path.join(dir, `oes-${t.id}-${stamp}.json`); fs.writeFileSync(f, JSON.stringify(await exportTenant(t.id)), { mode: 0o600 }); out.push(f);
    const old = fs.readdirSync(dir).filter(x => x.startsWith(`oes-${t.id}-`)).sort().slice(0, -keep); old.forEach(x => fs.unlinkSync(path.join(dir, x))); }
  return out;
}
export function startBackups() { const dir = process.env.OES_BACKUP_DIR; if (!dir) return; const every = Number(process.env.OES_BACKUP_EVERY_HOURS || 24) * 36e5;
  const run = () => backupAll(dir, Number(process.env.OES_BACKUP_KEEP || 14)).then(f => console.log('backup written', f.length, 'file(s)')).catch(e => console.error('backup failed', e.message)); run(); setInterval(run, every).unref(); }
