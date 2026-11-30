// Extra module operations (wave 2): conversions, locks, approvals, share links, full-text search, diff, renewals, rent runs, check-in, clinical views.
import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { auth, moduleActive, requirePerm } from './middleware.js';
import { query, tx, audit } from './db.js';
import { has } from './authz.js';
import { byId } from './modules.js';
import { fail } from './domain.js';
import { createRecord, updateRecord, mapRow } from './resources.js';
import { extraWhere, rowVisible, rowOwned } from './visibility.js';
import { runJobs } from './jobs.js';
import { notify } from './notify.js';
const sha = (t) => createHash('sha256').update(t).digest('hex'), today = () => new Date().toISOString().slice(0, 10), addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const ops2 = Router(), publicRoutes = Router();
const on = (method, mod, path, perm, fn) => ops2[method](path, auth, (q, r, n) => { q.params.mod = mod; moduleActive(q, r, n); }, ...(perm ? [requirePerm(perm)] : []), (q, r, n) => fn(q, r).catch(n));
const ctx = (q) => ({ tenant: q.tenant, user: q.user, mod: q.module });
async function rec(q, id, want) { const r = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module=$3`, [id, q.tenant.id, q.module.id])).rows[0]; if (!r || !rowVisible(q.user, r) || !rowOwned(q.user, r)) throw fail(404, 'Not found'); if (want && r.data.kind !== want) throw fail(422, `Not a ${want}`); return r; }
const patch = (id, p, status) => query(`update records set data=data||$1::jsonb, status=coalesce($3,status), updated_at=now() where id=$2`, [JSON.stringify(p), id, status ?? null]);
const month = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) });
// ---------- CRM ----------
on('get', 'crm', '/crm/pipeline', 'crm:read', async (q, r) => {
  const own = q.user.ownOnly ? ' and owner_id=$2' : '', params = q.user.ownOnly ? [q.tenant.id, q.user.sub] : [q.tenant.id];
  const rows = (await query(`select data->>'kind' kind,status,count(*)::int count,
    coalesce(sum((data->>'score')::numeric) filter (where data->>'kind'='lead'),0)::text lead_score_sum,
    coalesce(sum((data->>'weighted')::numeric) filter (where data->>'kind'='deal' and status<2),0)::text open_weighted
    from records where tenant_id=$1 and module='crm'${own} group by data->>'kind',status`, params)).rows;
  const stages = q.module.statuses.map((label, status) => ({ status, label, leads: 0, deals: 0, weightedValue: 0 }));
  const contacts = { total: 0 }, leads = { total: 0, active: 0, converted: 0, scoreTotal: 0 };
  const deals = { total: 0, open: 0, won: 0, weightedValue: 0 };
  for (const row of rows) {
    const stage = stages[row.status]; if (!stage) continue;
    const count = Number(row.count);
    if (row.kind === 'contact') contacts.total += count;
    else if (row.kind === 'lead') {
      leads.total += count; leads.scoreTotal += Number(row.lead_score_sum);
      if (row.status < 2) leads.active += count; else leads.converted += count;
      stage.leads = count;
    } else if (row.kind === 'deal') {
      deals.total += count; stage.deals = count;
      if (row.status < 2) { deals.open += count; deals.weightedValue += Number(row.open_weighted); stage.weightedValue = Number(row.open_weighted); }
      else if (row.status === 2) deals.won += count;
    }
  }
  r.json({ contacts, leads: { total: leads.total, active: leads.active, converted: leads.converted, averageScore: leads.total ? Math.round(leads.scoreTotal / leads.total) : 0 }, deals, stages });
});
on('post', 'crm', '/crm/records/:rid/convert', 'crm:create', async (q, r) => {
  const lead = await rec(q, q.params.rid, 'lead'); if (lead.status >= 2) throw fail(409, 'Lead already converted'); const value = z.object({ dealValue: z.number().int().min(0).default(0) }).parse(q.body || {}).dealValue;
  let contact = lead.data.email ? (await query(`select * from records where tenant_id=$1 and module='crm' and data->>'kind'='contact' and lower(data->>'email')=lower($2)`, [q.tenant.id, lead.data.email])).rows[0] : null;
  const c = contact ? mapRow(contact) : lead.data.email ? await createRecord({ ...ctx(q), input: { title: lead.data.name, data: { kind: 'contact', email: lead.data.email } } }) : null;
  const deal = await createRecord({ ...ctx(q), input: { title: `Deal: ${lead.data.name}`, data: { kind: 'deal', value, probability: Math.min(90, lead.data.score || 10), contact: lead.data.email } } });
  await updateRecord({ ...ctx(q), id: lead.id, input: { status: 2, data: { convertedAt: new Date().toISOString(), dealId: deal.id } } }); r.json({ contact: c, deal });
});
// ---------- Documents ----------
on('get', 'dms', '/dms/dashboard', 'dms:read', async (q, r) => {
  const own = q.user.ownOnly ? ' and owner_id=$2' : '', params = q.user.ownOnly ? [q.tenant.id, q.user.sub] : [q.tenant.id], start = params.length + 1, end = start + 1;
  const where = `tenant_id=$1 and module='dms' and data->>'kind'='document'${own}${extraWhere(q.user, 'dms')}`;
  params.push(today(), addDays(today(), 30));
  const row = (await query(`select count(*)::int total,
    count(*) filter (where status=1)::int review,
    count(*) filter (where data->>'retainUntil' < $${start})::int overdue,
    count(*) filter (where data->>'retainUntil' between $${start} and $${end})::int dueSoon,
    count(*) filter (where data->>'legalHold'='true')::int legalHold,
    count(*) filter (where data->>'lockedBy' is not null and data->>'lockedBy'<>'null')::int locked,
    count(*) filter (where data->'file' is not null and coalesce(data->>'text','')='')::int unindexed
    from records where ${where}`, params)).rows[0];
  const queue = (await query(`select id,title,status,data,updated_at from records where ${where}
    and (status=1 or data->>'retainUntil' between $${start} and $${end} or data->>'retainUntil'<$${start})
    order by case when status=1 then 0 else 1 end, data->>'retainUntil' nulls last, updated_at desc limit 12`, params)).rows;
  r.json({ total: Number(row.total), review: Number(row.review), overdue: Number(row.overdue), dueSoon: Number(row.duesoon), legalHold: Number(row.legalhold), locked: Number(row.locked), unindexed: Number(row.unindexed),
    queue: queue.map(x => ({ id: x.id, title: x.title, status: x.status, classification: x.data.classification || 'internal', retainUntil: x.data.retainUntil || null, reason: x.status === 1 ? 'Pending approval' : `Retention ${x.data.retainUntil < today() ? 'overdue' : 'due soon'}`, updatedAt: x.updated_at })) });
});
on('post', 'dms', '/dms/records/:rid/lock', 'dms:update', async (q, r) => { const d = await rec(q, q.params.rid, 'document'); const l = d.data.lockedBy; if (l && l.id !== q.user.sub) throw fail(409, `Already locked by ${l.name}`);
  await patch(d.id, { lockedBy: { id: q.user.sub, name: q.user.name, at: new Date().toISOString() } }); r.json({ locked: true }); });
on('post', 'dms', '/dms/records/:rid/unlock', 'dms:update', async (q, r) => { const d = await rec(q, q.params.rid, 'document'); const l = d.data.lockedBy; if (!l) return r.json({ locked: false }); if (l.id !== q.user.sub && !has(q.user, '*')) throw fail(403, 'Only the lock holder or an administrator can unlock');
  await patch(d.id, { lockedBy: null }); r.json({ locked: false }); });
on('post', 'dms', '/dms/records/:rid/approve', 'dms:update', async (q, r) => {
  const d = await rec(q, q.params.rid, 'document'); if (d.status !== 1) throw fail(409, 'Only documents in review can be approved'); if (d.owner_id === q.user.sub) throw fail(403, 'Four-eyes rule: the author cannot approve');
  const ap = d.data.approvals || []; if (ap.some(a => a.by === q.user.sub)) throw fail(409, 'You have already approved this version'); const next = [...ap, { by: q.user.sub, name: q.user.name, at: new Date().toISOString() }], need = d.data.requiredApprovals || 1;
  await patch(d.id, { approvals: next }); if (next.length >= need) { const done = await updateRecord({ ...ctx(q), id: d.id, input: { status: 2 } }); return r.json({ approved: true, approvals: next.length, needed: need, document: done }); } r.json({ approved: false, approvals: next.length, needed: need }); });
on('post', 'dms', '/dms/records/:rid/share', 'dms:update', async (q, r) => {
  const d = await rec(q, q.params.rid, 'document'); if (['confidential', 'secret'].includes(d.data.classification)) throw fail(403, 'Confidential documents cannot be shared by link');
  const b = z.object({ hours: z.number().min(1).max(720).default(24), maxViews: z.number().int().min(1).max(1000).default(10), password: z.string().min(4).max(72).optional() }).parse(q.body || {}), token = randomBytes(24).toString('base64url');
  await query('insert into share_links(token_hash,tenant_id,record_id,expires_at,max_views,password_hash,created_by) values ($1,$2,$3,$4,$5,$6,$7)', [sha(token), q.tenant.id, d.id, new Date(Date.now() + b.hours * 36e5), b.maxViews, b.password ? await bcrypt.hash(b.password, Number(process.env.BCRYPT_ROUNDS || 12)) : null, q.user.sub]);
  await audit(query, q.tenant.id, { actor: q.user.sub, action: 'share.create', module: 'dms', target: d.id, meta: { hours: b.hours, maxViews: b.maxViews, password: !!b.password } }); r.status(201).json({ url: `/api/v1/public/share/${token}`, expiresAt: new Date(Date.now() + b.hours * 36e5).toISOString(), maxViews: b.maxViews }); });
on('delete', 'dms', '/dms/records/:rid/share', 'dms:update', async (q, r) => { const d = await rec(q, q.params.rid, 'document'); await query('delete from share_links where record_id=$1 and tenant_id=$2', [d.id, q.tenant.id]); r.status(204).end(); });
on('post', 'dms', '/dms/records/:rid/favorite', 'dms:update', async (q, r) => {
  const d = await rec(q, q.params.rid, 'document'), favorites = Array.isArray(d.data.favorites) ? d.data.favorites : [];
  const exists = favorites.includes(q.user.sub), next = exists ? favorites.filter(id => id !== q.user.sub) : [...favorites, q.user.sub];
  await patch(d.id, { favorites: next }); r.json({ favorite: !exists });
});
on('post', 'dms', '/dms/records/:rid/recycle', 'dms:update', async (q, r) => {
  const d = await rec(q, q.params.rid, 'document'); if (d.data.legalHold) throw fail(409, 'Legal hold in force: this document cannot be recycled');
  await patch(d.id, { recycled: true, recycledAt: new Date().toISOString(), recycledBy: q.user.sub }); r.json({ recycled: true });
});
on('post', 'dms', '/dms/records/:rid/restore', 'dms:update', async (q, r) => {
  const d = await rec(q, q.params.rid, 'document'); await patch(d.id, { recycled: false, restoredAt: new Date().toISOString(), restoredBy: q.user.sub }); r.json({ restored: true });
});
on('get', 'dms', '/dms/recycle-bin', 'dms:read', async (q, r) => {
  const rows = (await query(`select id,title,status,data,updated_at from records where tenant_id=$1 and module='dms' and data->>'kind'='document' and data->>'recycled'='true' order by updated_at desc`, [q.tenant.id])).rows;
  r.json(rows.filter(x => rowVisible(q.user, x)).map(x => ({ id: x.id, title: x.title, recycledAt: x.data.recycledAt, updatedAt: x.updated_at })));
});
export async function resolveShare(token, password) { // validates a share link and counts the view
  const row = (await query('select * from share_links where token_hash=$1', [sha(token)])).rows[0]; if (!row) throw fail(404, 'Link not found'); if (new Date(row.expires_at) < new Date()) throw fail(410, 'Link expired'); if (row.views >= row.max_views) throw fail(410, 'View limit reached');
  if (row.password_hash && !(password && await bcrypt.compare(String(password), row.password_hash))) throw fail(401, 'Password required');
  const doc = (await query('select id,title,data,updated_at from records where id=$1', [row.record_id])).rows[0]; if (!doc) throw fail(404, 'Document no longer exists');
  await query('update share_links set views=views+1 where token_hash=$1', [row.token_hash]); await audit(query, row.tenant_id, { action: 'share.view', module: 'dms', target: row.record_id }); return { row, doc }; }
publicRoutes.get('/public/share/:token', (q, r, n) => (async () => { const { row, doc } = await resolveShare(q.params.token, q.query.password); r.setHeader('cache-control', 'no-store');
  r.json({ title: doc.title, name: doc.data.name, version: doc.data.version, text: doc.data.text ?? null, hasFile: !!doc.data.file, file: doc.data.file ? { name: doc.data.file.name, size: doc.data.file.size } : null, updatedAt: doc.updated_at, viewsLeft: row.max_views - row.views - 1 }); })().catch(n));
on('get', 'dms', '/dms/records/:rid/versions', 'dms:read', async (q, r) => { const d = await rec(q, q.params.rid, 'document'), chain = [d]; let cur = d;
  for (let i = 0; i < 50 && cur.data.previousId; i++) { cur = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module='dms'`, [cur.data.previousId, q.tenant.id])).rows[0]; if (!cur) break; chain.unshift(cur); }
  cur = d; for (let i = 0; i < 50; i++) { const nx = (await query(`select * from records where tenant_id=$1 and module='dms' and data->>'previousId'=$2 order by created_at limit 1`, [q.tenant.id, cur.id])).rows[0]; if (!nx) break; chain.push(nx); cur = nx; }
  r.json(chain.filter(x => rowVisible(q.user, x)).map(x => ({ id: x.id, version: x.data.version, status: x.status, createdAt: x.created_at, current: x.id === d.id }))); });
function lineDiff(a, b) { const n = a.length, m = b.length, dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1)); for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = []; let i = 0, j = 0; while (i < n && j < m) { if (a[i] === b[j]) { i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ type: '-', text: a[i++] }); else out.push({ type: '+', text: b[j++] }); } while (i < n) out.push({ type: '-', text: a[i++] }); while (j < m) out.push({ type: '+', text: b[j++] }); return out; }
on('get', 'dms', '/dms/records/:rid/diff', 'dms:read', async (q, r) => { const a = await rec(q, q.params.rid, 'document'), b = await rec(q, String(q.query.with), 'document'), A = (a.data.text || '').split('\n').slice(0, 1500), B = (b.data.text || '').split('\n').slice(0, 1500), h = lineDiff(A, B);
  r.json({ from: a.data.version, to: b.data.version, added: h.filter(x => x.type === '+').length, removed: h.filter(x => x.type === '-').length, changes: h.slice(0, 200) }); });
const ftsQuery = (own) => `select id,module,title,ts_rank(v, qy) rank, ts_headline('english', coalesce(data->>'text', data->>'body', detail, ''), qy, 'MaxWords=24,MinWords=8,StartSel=<<,StopSel=>>') snippet from records, websearch_to_tsquery('english', $3) qy, lateral (select to_tsvector('english', coalesce(title,'')||' '||coalesce(detail,'')||' '||coalesce(data->>'name','')||' '||coalesce(data->>'text','')||' '||coalesce(data->>'body','')||' '||coalesce(data->>'tags','')) v) s where tenant_id=$1 and module=$2 and v @@ qy${own}`;
on('get', 'dms', '/dms/search', 'dms:read', async (q, r) => { const term = String(q.query.q || '').trim(); if (term.length < 2) return r.json([]); const own = q.user.ownOnly ? ' and owner_id=$4' : '', p = [q.tenant.id, 'dms', term]; if (own) p.push(q.user.sub);
  r.json((await query(ftsQuery(own + extraWhere(q.user, 'dms')) + ' order by rank desc limit 25', p)).rows.map(x => ({ id: x.id, title: x.title, rank: Number(x.rank), snippet: x.snippet }))); });
on('get', 'help', '/help/suggest', 'help:read', async (q, r) => { const term = String(q.query.q || '').trim(); if (term.length < 3) return r.json([]);
  r.json((await query(ftsQuery(` and data->>'kind'='article'`) + ' order by rank desc limit 5', [q.tenant.id, 'help', term])).rows.map(x => ({ id: x.id, title: x.title, snippet: x.snippet }))); });
// ---------- Pharmacy ----------
on('get', 'pharm', '/pharm/fefo', 'pharm:read', async (q, r) => r.json((await query(`select id,data from records where tenant_id=$1 and module='pharm' and data->>'kind'='batch' and lower(data->>'drug')=lower($2) and (data->>'qty')::int>0 and data->>'expiry'>=$3 order by data->>'expiry', created_at`, [q.tenant.id, String(q.query.drug || ''), today()])).rows.map(x => ({ id: x.id, ...x.data }))));
on('post', 'pharm', '/pharm/dispense', 'pharm:update', async (q, r) => {
  const b = z.object({ batchId: z.string(), qty: z.number().int().positive(), rxId: z.string().optional() }).parse(q.body);
  r.json(await tx(async ({ query: x }) => {
    const bt = (await x(`select * from records where id::text=$1 and tenant_id=$2 and module='pharm' and data->>'kind'='batch' for update`, [b.batchId, q.tenant.id])).rows[0]; if (!bt) throw fail(404, 'Batch not found'); if (bt.data.expiry < today()) throw fail(409, 'Batch expired'); if (b.qty > bt.data.qty) throw fail(409, 'Insufficient quantity');
    let rxLeft = null; if (bt.data.controlled && !b.rxId) throw fail(409, 'Controlled drug: a prescription (rxId) is required');
    if (b.rxId) { const rx = (await x(`select * from records where id::text=$1 and tenant_id=$2 and module='pharm' and data->>'kind'='rx' for update`, [b.rxId, q.tenant.id])).rows[0]; if (!rx) throw fail(422, 'Unknown prescription'); if (rx.data.drug.toLowerCase() !== bt.data.drug.toLowerCase()) throw fail(409, `Prescription is for ${rx.data.drug}, not ${bt.data.drug}`);
      const allowed = rx.data.qty * (1 + rx.data.refills) - rx.data.dispensed; if (b.qty > allowed) throw fail(409, `Prescription allows only ${allowed} more`); rxLeft = allowed - b.qty; await x(`update records set data=jsonb_set(data,'{dispensed}',to_jsonb($1::int)), updated_at=now() where id=$2`, [rx.data.dispensed + b.qty, rx.id]); }
    const left = bt.data.qty - b.qty; await x(`update records set data=jsonb_set(data,'{qty}',to_jsonb($1::int)), status=$2, updated_at=now() where id=$3`, [left, left <= 10 ? 1 : bt.status, bt.id]);
    await audit(x, q.tenant.id, { actor: q.user.sub, action: bt.data.controlled ? 'dispense.controlled' : 'dispense', module: 'pharm', target: bt.id, meta: { qty: b.qty, rx: b.rxId || null, drug: bt.data.drug } }); return { left, prescriptionRemaining: rxLeft }; })); });
// ---------- Library / CMS / Restaurant / Projects ----------
on('get', 'lib', '/lib/overview', 'lib:read', async (q, r) => {
  const params = [q.tenant.id], filters = [];
  if (q.user.ownOnly) { params.push(q.user.sub); filters.push(`owner_id=$${params.length}`); }
  const scope = filters.length ? ' and ' + filters.join(' and ') : '';
  const rows = (await query(`select data->>'kind' kind,status,count(*)::int count,
    coalesce(sum((data->>'copies')::int) filter (where data->>'kind'='book'),0)::int copies,
    coalesce(sum((data->>'amount')::int) filter (where data->>'kind'='fine' and coalesce(data->>'paid','false')<>'true'),0)::int unpaid_fines
    from records where tenant_id=$1 and module='lib'${scope} group by data->>'kind',status`, params)).rows;
  const overdue = (await query(`select id,title,data from records where tenant_id=$1 and module='lib'
    and data->>'kind'='loan' and status=1 and data->>'due'<$${params.length + 1}${scope}
    order by data->>'due' limit 100`, [...params, today()])).rows;
  const count = (kind, status) => rows.filter(x => x.kind === kind && (status == null || Number(x.status) === status)).reduce((n, x) => n + Number(x.count), 0);
  const unpaidFines = rows.filter(x => x.kind === 'fine').reduce((n, x) => n + Number(x.unpaid_fines || 0), 0);
  r.json({
    titles: count('book'), copies: rows.filter(x => x.kind === 'book').reduce((n, x) => n + Number(x.copies || 0), 0),
    members: count('member'), activeLoans: count('loan', 1), overdueCount: overdue.length,
    holds: count('hold'), unpaidFines,
    overdue: overdue.map(x => ({ id: x.id, title: x.title, isbn: x.data.isbn, member: x.data.member, due: x.data.due,
      daysLate: Math.max(0, Math.floor((Date.parse(today()) - Date.parse(x.data.due)) / 864e5)) }))
  });
});
on('get', 'pos', '/pos/overview', 'pos:read', async (q, r) => {
  const params = [q.tenant.id], scope = q.user.ownOnly ? ' and owner_id=$2' : '';
  if (q.user.ownOnly) params.push(q.user.sub);
  const sales = (await query(`select count(*) filter (where data->>'kind' is null and created_at::date=current_date)::int today_count,
    coalesce(sum((data->>'total')::numeric) filter (where data->>'paid'='true' and created_at::date=current_date),0)::bigint today_revenue,
    count(*) filter (where data->>'paid'='true' and data->>'kind' is null)::int paid_count,
    count(*) filter (where data->>'kind'='return')::int return_count,
    count(*) filter (where data->>'kind'='shift' and status=0)::int open_shifts
    from records where tenant_id=$1 and module='pos'${scope}`, params)).rows[0];
  let inventory = { products: null, lowStock: null };
  if (has(q.user, 'inv:read')) {
    const ip = [q.tenant.id], iscope = q.user.ownOnly ? ' and owner_id=$2' : '';
    if (q.user.ownOnly) ip.push(q.user.sub);
    inventory = (await query(`select count(*)::int products,
      count(*) filter (where (data->>'qty')::int <= (data->>'reorderAt')::int)::int low_stock
      from records where tenant_id=$1 and module='inv' and (data->>'kind' is null or data->>'kind'='item')${iscope}`, ip)).rows[0];
    inventory = { products: Number(inventory.products), lowStock: Number(inventory.low_stock) };
  }
  r.json({ ...inventory, todaySales: Number(sales.today_count), todayRevenue: Number(sales.today_revenue),
    paidSales: Number(sales.paid_count), returns: Number(sales.return_count), openShifts: Number(sales.open_shifts) });
});
on('post', 'lib', '/lib/records/:rid/renew', 'lib:update', async (q, r) => { const l = await rec(q, q.params.rid, 'loan'); if (l.status !== 1) throw fail(409, 'Only active loans can be renewed'); if ((l.data.renewals || 0) >= 2) throw fail(409, 'Renewal limit reached (2)');
  if ((await query(`select 1 from records where tenant_id=$1 and module='lib' and data->>'kind'='hold' and data->>'isbn'=$2 limit 1`, [q.tenant.id, l.data.isbn])).rows.length) throw fail(409, 'Another member is waiting for this title');
  const due = addDays(l.data.due > today() ? l.data.due : today(), 14); await patch(l.id, { due, renewals: (l.data.renewals || 0) + 1 }); r.json({ due, renewals: (l.data.renewals || 0) + 1 }); });
on('post', 'cms', '/cms/records/:rid/restore', 'cms:update', async (q, r) => { const p = await rec(q, q.params.rid), i = z.object({ index: z.number().int().min(0) }).parse(q.body).index, rv = (p.data.revisions || [])[i]; if (!rv) throw fail(404, 'Revision not found'); r.json(await updateRecord({ ...ctx(q), id: p.id, input: { data: { body: rv.body } } })); });
on('post', 'rest', '/rest/records/:rid/split', 'rest:read', async (q, r) => { const o = await rec(q, q.params.rid), n = z.object({ parts: z.number().int().min(2).max(20) }).parse(q.body).parts, t = o.data.total; if (!t) throw fail(422, 'Order has no total'); const base = Math.floor(t / n), extra = t - base * n; r.json({ total: t, parts: Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0)) }); });
on('get', 'pm', '/pm/records/:rid/burn', 'pm:read', async (q, r) => { const t = await rec(q, q.params.rid); if (t.data.kind) throw fail(422, 'Not a task'); const logged = Number((await query(`select coalesce(sum((data->>'hours')::numeric),0) h from records where tenant_id=$1 and module='pm' and data->>'kind'='timesheet' and data->>'task'=$2`, [q.tenant.id, t.id])).rows[0].h), est = t.data.estimateH || null;
  r.json({ estimateH: est, loggedH: logged, remainingH: est == null ? null : Math.max(0, est - logged), percent: est ? Math.min(100, Math.round(100 * logged / est)) : null, overBudget: est != null && logged > est }); });
// ---------- Events / Real estate / Membership ----------
on('post', 'evt', '/evt/checkin', 'evt:update', async (q, r) => { const code = String(q.body?.code || '').toUpperCase(); const t = (await query(`select * from records where tenant_id=$1 and module='evt' and data->>'kind'='ticket' and data->>'code'=$2`, [q.tenant.id, code])).rows[0]; if (!t) throw fail(404, 'Unknown ticket code');
  if (t.data.used) throw fail(409, `Already checked in at ${t.data.usedAt}`); if (t.data.total > 0 && !t.data.paid) throw fail(409, 'Ticket is unpaid'); const ev = (await query('select title from records where id::text=$1', [t.data.event])).rows[0];
  await patch(t.id, { used: true, usedAt: new Date().toISOString() }); r.json({ holder: t.data.holder, event: ev?.title }); });
on('post', 're', '/re/rent-run', 're:create', async (q, r) => { const m = month.parse(q.body).month, leases = (await query(`select * from records where tenant_id=$1 and module='re' and data->>'kind'='lease' and data->>'start'<=$3 and data->>'end'>=$2`, [q.tenant.id, m + '-01', m + '-31'])).rows; let created = 0, skipped = 0;
  for (const l of leases) { try { await createRecord({ ...ctx(q), input: { title: `Rent ${m}: ${l.data.tenant}`, data: { kind: 'rent', lease: l.id, month: m, amount: l.data.rent } } }); created++; } catch (e) { if (e.status === 409) skipped++; else throw e; } } r.json({ month: m, created, skipped }); });
on('get', 're', '/re/arrears', 're:read', async (q, r) => { const rows = (await query(`select id,title,data from records where tenant_id=$1 and module='re' and data->>'kind'='rent' and coalesce(data->>'paid','false')<>'true' and data->>'dueDate'<$2 order by data->>'dueDate'`, [q.tenant.id, today()])).rows;
  r.json({ count: rows.length, totalOutstanding: rows.reduce((s, x) => s + x.data.total, 0), items: rows.map(x => ({ id: x.id, title: x.title, month: x.data.month, dueDate: x.data.dueDate, amount: x.data.total })) }); });
on('post', 'mem', '/mem/pledge-run', 'mem:create', async (q, r) => { const m = month.parse(q.body).month, ps = (await query(`select * from records where tenant_id=$1 and module='mem' and data->>'kind'='pledge'`, [q.tenant.id])).rows; let created = 0, skipped = 0;
  for (const p of ps) { if ((await query(`select 1 from records where tenant_id=$1 and module='mem' and data->>'kind'='donation' and data->>'pledge'=$2 and data->>'month'=$3`, [q.tenant.id, p.id, m])).rows.length) { skipped++; continue; }
    await createRecord({ ...ctx(q), input: { title: `Pledge ${m}: ${p.data.member}`, data: { kind: 'donation', member: p.data.member, amount: p.data.amount, fund: p.data.fund, pledge: p.id, month: m } } }); created++; } r.json({ month: m, created, skipped }); });
// ---------- Hospital clinical views ----------
const patientOf = async (q, id, bypass = false) => { const p = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module='hosp' and data->>'kind'='patient'`, [id, q.tenant.id])).rows[0]; if (!p || (!bypass && !rowVisible(q.user, p))) throw fail(404, 'Not found'); return p; };
on('get', 'hosp', '/hosp/dashboard', 'hosp:read', async (q, r) => {
  const own = q.user.ownOnly ? ' and owner_id=$2' : '', params = q.user.ownOnly ? [q.tenant.id, q.user.sub] : [q.tenant.id], day = params.length + 1;
  params.push(today());
  const where = `tenant_id=$1 and module='hosp'${own}${extraWhere(q.user, 'hosp')}`;
  const row = (await query(`select
    count(*) filter (where data->>'kind'='bed')::int beds,
    count(distinct data->>'bed') filter (where data->>'kind'='patient' and status=1 and coalesce(data->>'bed','')<>'')::int occupied,
    count(*) filter (where data->>'kind'='patient' and status=1 and coalesce((data->>'lastNews2')::numeric,0)>=5)::int atRisk,
    count(*) filter (where data->>'kind'='appointment' and status<2 and data->>'start' like ($${day}||'%'))::int appointmentsToday,
    count(*) filter (where data->>'kind'='visit' and data->>'state'='waiting')::int waitingVisits,
    count(*) filter (where data->>'kind'='order' and data->>'type'='lab' and status<2)::int labPending,
    count(*) filter (where data->>'kind'='result' and data->>'critical'='true')::int criticalResults,
    count(*) filter (where data->>'kind'='claim' and data->>'state' in ('submitted','approved'))::int claimsOutstanding,
    coalesce(sum((data->>'amount')::numeric) filter (where data->>'kind'='claim' and data->>'state' in ('submitted','approved')),0)::text claimValue
    from records where ${where}`, params)).rows[0];
  const beds = Number(row.beds), occupied = Number(row.occupied);
  r.json({ beds: { total: beds, occupied, available: Math.max(0, beds - occupied), occupancyPercent: beds ? Math.round(100 * occupied / beds) : 0 },
    atRisk: Number(row.atrisk), appointmentsToday: Number(row.appointmentstoday), waitingVisits: Number(row.waitingvisits), labPending: Number(row.labpending),
    criticalResults: Number(row.criticalresults), claims: { outstanding: Number(row.claimsoutstanding), amount: Number(row.claimvalue) }, updatedAt: new Date().toISOString() });
});
on('post', 'hosp', '/hosp/records/:rid/break-glass', 'hosp:read', async (q, r) => { const reason = z.object({ reason: z.string().min(10).max(500) }).parse(q.body).reason, p = await patientOf(q, q.params.rid, true), after = [];
  await audit(query, q.tenant.id, { actor: q.user.sub, action: 'break-glass', module: 'hosp', target: p.id, meta: { reason } }); await notify(query, q.tenant.id, { title: `Break-glass access: ${p.title}`, body: `${q.user.name}: ${reason}` }, after); after.forEach(f => f()); r.json(mapRow(p)); });
on('get', 'hosp', '/hosp/records/:rid/timeline', 'hosp:read', async (q, r) => { const p = await patientOf(q, q.params.rid);
  const rows = (await query(`select id,title,status,data,created_at from records where tenant_id=$1 and module='hosp' and (data->>'patient'=$2 or data->>'order' in (select id::text from records where tenant_id=$1 and module='hosp' and data->>'kind'='order' and data->>'patient'=$2)) order by created_at desc limit 300`, [q.tenant.id, p.id])).rows;
  const label = { order: (d) => `${d.type}: ${d.item}`, result: (d) => `${d.value} ${d.unit}${d.abnormal ? ' (ABNORMAL)' : ''}`, vitals: (d) => `NEWS2 ${d.news2} (${d.risk})`, mar: (d) => `${d.drug} ${d.dose} given by ${d.by}`, note: (d) => `${d.type}: ${d.text.slice(0, 80)}`, appointment: (d) => `${d.doctor} at ${d.start}`, visit: (d) => `${d.state}: ${d.reason}`, diagnosis: (d) => `${d.code}: ${d.description} (${d.state})`, vaccination: (d) => `${d.vaccine} · ${d.dose} on ${d.administeredAt}`, charge: (d) => `${d.description} x${d.qty}`, bill: (d) => `Bill ${d.total}` };
  r.json({ patient: { id: p.id, name: p.title, status: p.status, allergies: p.data.allergies || [] }, events: rows.map(x => ({ at: x.created_at, type: x.data.kind, title: x.title, summary: label[x.data.kind]?.(x.data) || '' })) }); });
on('get', 'hosp', '/hosp/census', 'hosp:read', async (q, r) => { const rows = (await query(`select data,status from records where tenant_id=$1 and module='hosp' and data->>'kind' in ('bed','patient')`, [q.tenant.id])).rows, beds = rows.filter(x => x.data.kind === 'bed').map(x => x.data), adm = rows.filter(x => x.data.kind === 'patient' && x.status === 1), wards = {};
  for (const b of beds) { const w = (wards[b.ward] ||= { ward: b.ward, beds: 0, occupied: 0 }); w.beds++; if (adm.some(p => p.data.bed === b.number)) w.occupied++; }
  r.json({ wards: Object.values(wards).map(w => ({ ...w, occupancyPercent: Math.round(100 * w.occupied / w.beds) })), admitted: adm.length, atRisk: adm.filter(p => (p.data.lastNews2 ?? 0) >= 5).length }); });
on('get', 'hosp', '/hosp/queue', 'hosp:read', async (q, r) => {
  const rows = (await query(`select id,title,status,data,created_at from records where tenant_id=$1 and module='hosp' and data->>'kind'='visit' order by case data->>'state' when 'waiting' then 0 when 'triage' then 1 when 'in-progress' then 2 else 3 end, created_at`, [q.tenant.id])).rows;
  r.json(rows.map(x => ({ id: x.id, patientId: x.data.patient, patient: x.title, state: x.data.state, reason: x.data.reason, clinician: x.data.clinician, arrivedAt: x.data.arrivedAt, createdAt: x.created_at })));
});
on('get', 'hosp', '/hosp/appointments', 'hosp:read', async (q, r) => {
  const day = String(q.query.date || today()), rows = (await query(`select id,title,status,data,created_at from records where tenant_id=$1 and module='hosp' and data->>'kind'='appointment' and data->>'start' like $2 order by data->>'start'`, [q.tenant.id, day + '%'])).rows;
  r.json(rows.map(x => ({ id: x.id, patientId: x.data.patient, patient: x.title, doctor: x.data.doctor, start: x.data.start, end: x.data.end, reason: x.data.reason, status: x.status })));
});
on('get', 'hosp', '/hosp/doctors', 'hosp:read', async (q, r) => {
  const rows = (await query(`select id,name,email,role from users where tenant_id=$1 and active=true and role in ('admin','staff') order by name`, [q.tenant.id])).rows;
  r.json(rows.map(x => ({ id: x.id, name: x.name, email: x.email, role: x.role })));
});
on('post', 'hosp', '/hosp/appointments/book', 'hosp:create', async (q, r) => {
  const b = z.object({ patientName: z.string().trim().min(2).max(80), doctor: z.string().trim().min(2).max(80), start: z.string().min(16).max(40), minutes: z.number().int().min(5).max(240).default(20), reason: z.string().trim().max(300).optional() }).parse(q.body);
  const start = new Date(b.start); if (Number.isNaN(start.getTime()) || start.getTime() <= Date.now()) throw fail(400, 'Appointment date must be in the future');
  const end = new Date(start.getTime() + b.minutes * 60000);
  const iso = (d) => d.toISOString().slice(0, 16);
  const doctor = (await query(`select id,name,email from users where tenant_id=$1 and active=true and role in ('admin','staff') and (lower(name)=lower($2) or lower(email)=lower($2))`, [q.tenant.id, b.doctor])).rows[0];
  if (!doctor) throw fail(422, 'Unknown doctor');
  const existing = (await query(`select id from records where tenant_id=$1 and module='hosp' and data->>'kind'='appointment' and status<2 and lower(data->>'doctor')=lower($2) and data->>'start'<$4 and data->>'end'>$3`, [q.tenant.id, doctor.name, iso(start), iso(end)])).rows;
  if (existing.length) throw fail(409, 'This doctor is already booked for that time');
  let patient = (await query(`select * from records where tenant_id=$1 and module='hosp' and data->>'kind'='patient' and owner_id=$2 order by created_at desc limit 1`, [q.tenant.id, q.user.sub])).rows[0];
  if (!patient) patient = (await query(`insert into records(id,tenant_id,module,title,detail,status,data,owner_id) values (gen_random_uuid(),$1,'hosp',$2,$3,0,$4,$5) returning *`, [q.tenant.id, b.patientName, 'Patient registered through appointment booking', JSON.stringify({ kind: 'patient', gender: 'unknown', allergies: [], dob: null }), q.user.sub])).rows[0];
  const appt = (await query(`insert into records(id,tenant_id,module,title,detail,status,data,owner_id) values (gen_random_uuid(),$1,'hosp',$2,$3,0,$4,$5) returning *`, [q.tenant.id, `${b.patientName} with ${doctor.name}`, b.reason || 'Patient-booked appointment', JSON.stringify({ kind: 'appointment', patient: patient.id, doctor: doctor.name, start: iso(start), end: iso(end), minutes: b.minutes, reason: b.reason || '', source: 'patient' }), q.user.sub])).rows[0];
  await audit(query, q.tenant.id, { actor: q.user.sub, action: 'appointment.book', module: 'hosp', target: appt.id, meta: { doctor: doctor.name, start: iso(start) } });
  const after = []; await notify(query, q.tenant.id, { userId: doctor.id, title: 'New patient appointment', body: `${b.patientName} · ${iso(start)}` }, after); after.forEach(fn => fn());
  r.status(201).json(mapRow(appt));
});
on('get', 'hosp', '/hosp/appointments/my', 'hosp:read', async (q, r) => {
  const rows = (await query(`select id,title,status,data,created_at from records where tenant_id=$1 and module='hosp' and data->>'kind'='appointment' and owner_id=$2 order by data->>'start' desc`, [q.tenant.id, q.user.sub])).rows;
  r.json(rows.map(x => ({ id: x.id, doctor: x.data.doctor, start: x.data.start, end: x.data.end, reason: x.data.reason, status: x.status })));
});
on('post', 'hosp', '/hosp/appointments/:rid/cancel', 'hosp:create', async (q, r) => {
  const appt = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module='hosp' and data->>'kind'='appointment'`, [q.params.rid, q.tenant.id])).rows[0];
  if (!appt) throw fail(404, 'Appointment not found');
  if (q.user.ownOnly && appt.owner_id !== q.user.sub) throw fail(404, 'Appointment not found');
  if (appt.status >= 2) throw fail(409, 'Appointment is already completed or cancelled');
  await patch(appt.id, { cancelledAt: new Date().toISOString(), cancelledBy: q.user.sub }, 2);
  r.json({ cancelled: true });
});
on('post', 'hosp', '/hosp/queue/:rid/transition', 'hosp:update', async (q, r) => {
  const visit = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module='hosp' and data->>'kind'='visit'`, [q.params.rid, q.tenant.id])).rows[0];
  if (!visit) throw fail(404, 'Visit not found');
  const state = z.enum(['triage', 'in-progress', 'completed', 'cancelled']).parse(q.body?.state);
  const next = { waiting: ['triage', 'cancelled'], triage: ['in-progress', 'cancelled'], 'in-progress': ['completed', 'cancelled'], completed: [], cancelled: [] };
  if (!next[visit.data.state]?.includes(state)) throw fail(409, `A ${visit.data.state} visit cannot become ${state}`);
  const patchData = { state, ...(state === 'in-progress' ? { startedAt: new Date().toISOString() } : {}), ...(state === 'completed' ? { completedAt: new Date().toISOString() } : {}) };
  await patch(visit.id, patchData, state === 'completed' || state === 'cancelled' ? 2 : visit.status);
  r.json({ state });
});
on('get', 'hosp', '/hosp/records/:rid/discharge-summary', 'hosp:read', async (q, r) => { const p = await patientOf(q, q.params.rid), all = (await query(`select title,data,created_at from records where tenant_id=$1 and module='hosp' and data->>'patient'=$2 order by created_at`, [q.tenant.id, p.id])).rows, of = (k) => all.filter(x => x.data.kind === k);
  const ordIds = (await query(`select id from records where tenant_id=$1 and module='hosp' and data->>'kind'='order' and data->>'patient'=$2`, [q.tenant.id, p.id])).rows.map(x => x.id), results = (await query(`select title,data from records where tenant_id=$1 and module='hosp' and data->>'kind'='result'`, [q.tenant.id])).rows.filter(x => ordIds.includes(x.data.order));
  const s = { patient: p.title, allergies: p.data.allergies || [], notes: of('note').map(n => ({ type: n.data.type, text: n.data.text, by: n.data.author })), medications: [...new Set(of('mar').map(m => `${m.data.drug} ${m.data.dose}`))], abnormalResults: results.filter(x => x.data.abnormal).map(x => `${x.title}: ${x.data.value} ${x.data.unit}`), lastNews2: p.data.lastNews2 ?? null, openCharges: of('charge').filter(c => !c.data.billed).length };
  s.text = [`DISCHARGE SUMMARY – ${s.patient}`, `Allergies: ${s.allergies.join(', ') || 'none recorded'}`, `Medications given: ${s.medications.join('; ') || 'none'}`, `Abnormal results: ${s.abnormalResults.join('; ') || 'none'}`, `Last NEWS2: ${s.lastNews2 ?? 'n/a'}`, ...s.notes.map(n => `[${n.type}] ${n.text}`)].join('\n'); r.json(s); });
// ---------- Admin ----------
ops2.post('/admin/jobs/run', auth, requirePerm('admin:modules'), (q, r, n) => runJobs().then(o => r.json(o)).catch(n));

// ---------- Estate management ----------
const tid = (q) => q.tenant.id, Q = (q, sql, p = []) => query(sql, [tid(q), ...p]).then(x => x.rows);
const unitUsers = async (q, unit) => (await Q(q, `select u.id from records r join users u on u.tenant_id=r.tenant_id and lower(u.email)=lower(r.data->>'email') where r.tenant_id=$1 and r.module='estate' and r.data->>'kind'='resident' and r.data->>'unit'=$2`, [unit])).map(x => x.id);
const myUnits = async (q) => (await Q(q, `select r.data->>'unit' u from records r join users u on lower(u.email)=lower(r.data->>'email') where r.tenant_id=$1 and r.module='estate' and r.data->>'kind'='resident' and u.id=$2`, [q.user.sub])).map(x => x.u);
const kinds = (q, k, extra = '') => Q(q, `select * from records where tenant_id=$1 and module='estate' and data->>'kind'='${k}'${extra}`);
on('post', 'estate', '/estate/levy-run', 'estate:create', async (q, r) => {
  const b = z.object({ period: z.string().regex(/^\d{4}-\d{2}$/), description: z.string().default('Service charge') }).parse(q.body), mm = b.period.slice(5), units = await kinds(q, 'unit'), residents = await kinds(q, 'resident'), plans = Object.fromEntries((await kinds(q, 'levyplan')).map(p => [p.data.name.toLowerCase(), p.data]));
  let created = 0; const skipped = [];
  for (const u of units) { if (!residents.some(x => x.data.unit === u.data.number)) { skipped.push({ unit: u.data.number, reason: 'vacant' }); continue; } const plan = plans[(u.data.levyPlan || 'standard').toLowerCase()]; if (!plan) { skipped.push({ unit: u.data.number, reason: 'no levy plan' }); continue; }
    if ((plan.frequency === 'quarterly' && !['01', '04', '07', '10'].includes(mm)) || (plan.frequency === 'annual' && mm !== '01')) { skipped.push({ unit: u.data.number, reason: `plan is ${plan.frequency}` }); continue; }
    try { await createRecord({ ...ctx(q), input: { title: `${b.description} ${b.period}: Unit ${u.data.number}`, data: { kind: 'levy', unit: u.data.number, period: b.period, description: b.description, amount: plan.amount } } }); created++; } catch (e) { if (e.status === 409) skipped.push({ unit: u.data.number, reason: 'already billed' }); else throw e; } }
  r.json({ period: b.period, created, skipped }); });
on('post', 'estate', '/estate/late-fees', 'estate:create', async (q, r) => {
  const b = z.object({ graceDays: z.number().int().min(0).default(14), percent: z.number().min(0.1).max(50).default(5) }).parse(q.body || {}), cutoff = addDays(today(), -b.graceDays); let created = 0;
  const levies = await kinds(q, 'levy', ` and coalesce(data->>'paid','false')<>'true' and data->>'description'<>'Late fee' and data->>'dueDate'<'${cutoff}'`), existing = new Set((await kinds(q, 'levy', ` and data->>'description'='Late fee'`)).map(x => x.data.lateFeeFor));
  for (const l of levies) { if (existing.has(l.id)) continue; await createRecord({ ...ctx(q), input: { title: `Late fee: ${l.title}`, data: { kind: 'levy', unit: l.data.unit, period: l.data.period, description: 'Late fee', amount: Math.max(1, Math.round(l.data.total * b.percent / 100)), lateFeeFor: l.id, dueDate: addDays(today(), 14) } } }); created++; }
  r.json({ created, overdue: levies.length }); });
on('get', 'estate', '/estate/ledger/:unit', 'estate:read', async (q, r) => {
  if (q.user.ownOnly && !(await myUnits(q)).includes(q.params.unit)) throw fail(403, 'Not your unit'); const ls = await kinds(q, 'levy', ` and data->>'unit'=$2 order by created_at`.replace('$2', `'${String(q.params.unit).replace(/'/g, "''")}'`)), t = today();
  const sum = (f) => ls.filter(f).reduce((s, x) => s + x.data.total, 0); r.json({ unit: q.params.unit, billed: sum(() => true), paid: sum(x => x.data.paid), outstanding: sum(x => !x.data.paid), overdue: sum(x => !x.data.paid && x.data.dueDate < t), charges: ls.map(x => ({ id: x.id, description: x.data.description, period: x.data.period, amount: x.data.total, dueDate: x.data.dueDate, paid: !!x.data.paid })) }); });
const visitorByCode = async (q, code, st) => (await Q(q, `select * from records where tenant_id=$1 and module='estate' and data->>'kind'='visitor' and data->>'code'=$2 and status=$3 order by created_at desc limit 1`, [String(code || ''), st]))[0];
on('post', 'estate', '/estate/gate/checkin', 'estate:update', async (q, r) => {
  const v = await visitorByCode(q, q.body?.code, 0); if (!v) { if (await visitorByCode(q, q.body?.code, 1)) throw fail(409, 'Visitor is already inside'); throw fail(404, 'Unknown or already used pass'); }
  const at = Date.parse(v.data.expectedAt + ':00Z'), now = Date.now(); if (now < at - 36e5 || now > at + v.data.validHours * 36e5) throw fail(409, 'Pass is outside its valid time window');
  const bl = (await kinds(q, 'blacklist')).find(b => (b.data.name && b.data.name.toLowerCase() === v.data.visitorName.toLowerCase()) || (b.data.plate && b.data.plate === v.data.vehiclePlate)); if (bl) { await audit(query, tid(q), { actor: q.user.sub, action: 'gate.denied', module: 'estate', target: v.id, meta: { reason: bl.data.reason } }); throw fail(409, `Entry denied (blacklist): ${bl.data.reason}`); }
  await patch(v.id, { enteredAt: new Date().toISOString() }, 1); const after = []; for (const id of await unitUsers(q, v.data.unit)) await notify(query, tid(q), { userId: id, title: `Visitor arrived: ${v.data.visitorName}`, body: v.data.purpose }, after); after.forEach(f => f());
  r.json({ visitor: v.data.visitorName, unit: v.data.unit, plate: v.data.vehiclePlate || null, purpose: v.data.purpose }); });
on('post', 'estate', '/estate/gate/checkout', 'estate:update', async (q, r) => { const v = await visitorByCode(q, q.body?.code, 1); if (!v) throw fail(404, 'No such visitor on site'); await patch(v.id, { leftAt: new Date().toISOString() }, 2); r.json({ visitor: v.data.visitorName, left: true }); });
on('get', 'estate', '/estate/gate/onsite', 'estate:update', async (q, r) => r.json((await kinds(q, 'visitor', ' and status=1')).map(v => ({ visitor: v.data.visitorName, unit: v.data.unit, plate: v.data.vehiclePlate || null, since: v.data.enteredAt }))));
on('post', 'estate', '/estate/records/:rid/rate', 'estate:read', async (q, r) => { const x = await rec(q, q.params.rid, 'request'), rating = z.object({ rating: z.number().int().min(1).max(5) }).parse(q.body).rating; if (x.owner_id !== q.user.sub) throw fail(403, 'Only the requester can rate'); if (x.status !== 2) throw fail(409, 'You can rate once the request is closed'); if (x.data.rating) throw fail(409, 'Already rated'); await patch(x.id, { rating }); r.json({ rating }); });
on('get', 'estate', '/estate/polls/:rid/results', 'estate:read', async (q, r) => {
  const p = await rec(q, q.params.rid, 'poll'), closed = p.status === 2 || Date.parse(p.data.closesAt) <= Date.now(); if (q.user.ownOnly && !closed) throw fail(403, 'Results are published when voting closes');
  const votes = await kinds(q, 'vote', ` and data->>'poll'='${p.id}'`), counts = p.data.options.map((o, i) => ({ option: o, votes: votes.filter(v => v.data.option === i).length })), eligible = new Set((await kinds(q, 'resident')).map(x => x.data.unit)).size;
  r.json({ question: p.data.question, closed, counts, totalVotes: votes.length, eligibleUnits: eligible, turnoutPercent: eligible ? Math.round(100 * votes.length / eligible) : 0 }); });
on('post', 'estate', '/estate/utility-run', 'estate:create', async (q, r) => {
  const b = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), rates: z.record(z.string(), z.number().int().min(0)) }).parse(q.body), meters = await kinds(q, 'meter'), reads = await kinds(q, 'reading'), agg = {}; let created = 0; const skipped = [];
  for (const m of meters) { const c = reads.filter(x => x.data.meter === m.id && String(x.data.readingDate).startsWith(b.month)).reduce((s, x) => s + (x.data.consumption || 0), 0); if (c > 0) { const k = m.data.unit + '|' + m.data.type; agg[k] = (agg[k] || 0) + c; } }
  for (const [k, cons] of Object.entries(agg)) { const [unit, type] = k.split('|'), rate = b.rates[type]; if (rate == null) { skipped.push({ unit, type, reason: 'no rate' }); continue; } const amount = Math.round(cons * rate); if (amount < 1) continue; const desc = `${type[0].toUpperCase() + type.slice(1)} ${b.month}`;
    try { await createRecord({ ...ctx(q), input: { title: `${desc}: Unit ${unit}`, data: { kind: 'levy', unit, period: b.month, description: desc, amount } } }); created++; } catch (e) { if (e.status === 409) skipped.push({ unit, type, reason: 'already billed' }); else throw e; } }
  r.json({ month: b.month, created, skipped }); });
on('get', 'estate', '/estate/finance-summary', 'estate:read', async (q, r) => {
  if (q.user.ownOnly) throw fail(403, 'Forbidden'); const year = String(q.query.year || new Date().getFullYear()), ls = (await kinds(q, 'levy')).filter(x => String(x.data.period).startsWith(year)), ex = (await kinds(q, 'expense')).filter(x => String(x.data.date).startsWith(year)), t = today();
  const sum = (a, f) => a.filter(f).reduce((s, x) => s + (x.data.total ?? x.data.amount), 0), byCat = {}; for (const e of ex) byCat[e.data.category] = (byCat[e.data.category] || 0) + e.data.amount;
  r.json({ year, billed: sum(ls, () => true), collected: sum(ls, x => x.data.paid), outstanding: sum(ls, x => !x.data.paid), overdue: sum(ls, x => !x.data.paid && x.data.dueDate < t), collectionRatePercent: ls.length ? Math.round(100 * sum(ls, x => x.data.paid) / Math.max(1, sum(ls, () => true))) : 0, expensesByCategory: byCat, totalExpenses: sum(ex, () => true), netReserve: sum(ls, x => x.data.paid) - sum(ex, () => true) }); });

// ---------- Hospital lab, claims, theatre ----------
on('post', 'hosp', '/hosp/lab/import', 'hosp:create', async (q, r) => {
  const rows = z.array(z.object({ barcode: z.string(), testCode: z.string().optional(), value: z.number(), unit: z.string().optional() })).max(500).parse(q.body?.results), out = [];
  for (const [i, x] of rows.entries()) { try { const sp = (await query(`select * from records where tenant_id=$1 and module='hosp' and data->>'kind'='specimen' and data->>'barcode'=$2`, [q.tenant.id, x.barcode])).rows[0]; if (!sp) throw fail(404, 'Unknown specimen barcode');
      const dup = (await query(`select 1 from records where tenant_id=$1 and module='hosp' and data->>'kind'='result' and data->>'order'=$2 and coalesce(data->>'testCode','')=$3 limit 1`, [q.tenant.id, sp.data.order, x.testCode || ''])).rows.length; if (dup) { out.push({ row: i, status: 'duplicate' }); continue; }
      const res = await createRecord({ ...ctx(q), input: { title: `Result ${x.barcode}`, data: { kind: 'result', order: sp.data.order, value: x.value, unit: x.unit, testCode: x.testCode } } }); out.push({ row: i, status: 'imported', id: res.id, abnormal: res.data.abnormal, critical: res.data.critical }); }
    catch (e) { if (!e.status) throw e; out.push({ row: i, status: 'failed', error: e.message }); } }
  r.json({ imported: out.filter(x => x.status === 'imported').length, duplicates: out.filter(x => x.status === 'duplicate').length, failed: out.filter(x => x.status === 'failed').length, results: out }); });
on('get', 'hosp', '/hosp/lab/worklist', 'hosp:read', async (q, r) => { const os = (await query(`select o.id,o.title,o.data->>'testCode' "testCode",o.data->>'priority' priority,o.data->>'patient' patient,(select s.data->>'state' from records s where s.tenant_id=o.tenant_id and s.module='hosp' and s.data->>'kind'='specimen' and s.data->>'order'=o.id::text limit 1) specimen from records o where o.tenant_id=$1 and o.module='hosp' and o.data->>'kind'='order' and o.data->>'type'='lab' and o.status<2 order by (o.data->>'priority'='urgent') desc, o.created_at`, [q.tenant.id])).rows; r.json(os); });
on('get', 'hosp', '/hosp/claims/summary', 'hosp:read', async (q, r) => { const cs = (await query(`select data from records where tenant_id=$1 and module='hosp' and data->>'kind'='claim'`, [q.tenant.id])).rows.map(x => x.data), by = {};
  for (const c of cs) { const i = (by[c.insurer] ||= { insurer: c.insurer, submitted: 0, approved: 0, rejected: 0, paid: 0, amounts: { submitted: 0, approved: 0, rejected: 0, paid: 0 } }); i[c.state]++; i.amounts[c.state] += c.amount; }
  r.json({ insurers: Object.values(by).map(i => ({ ...i, outstanding: i.amounts.submitted + i.amounts.approved })), totalOutstanding: cs.filter(c => ['submitted', 'approved'].includes(c.state)).reduce((s, c) => s + c.amount, 0) }); });
on('get', 'hosp', '/hosp/theatre/schedule', 'hosp:read', async (q, r) => { const day = String(q.query.date || today()), rows = (await query(`select title,status,data from records where tenant_id=$1 and module='hosp' and data->>'kind'='surgery' and data->>'start' like $2 order by data->>'start'`, [q.tenant.id, day + '%'])).rows, by = {};
  for (const x of rows) (by[x.data.theatre] ||= []).push({ procedure: x.data.procedure, surgeon: x.data.surgeon, start: x.data.start, end: x.data.end, status: ['scheduled', 'in theatre', 'completed'][x.status], checklistComplete: Object.values(x.data.checklist || {}).every(Boolean) }); r.json({ date: day, theatres: by }); });
