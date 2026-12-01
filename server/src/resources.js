// One generic resource engine serves every module (/api/v1/:mod/records); module rules plug in through domain.js hooks.
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { auth, moduleActive, modPerm, requirePerm } from './middleware.js';
import { has, isAdmin } from './authz.js';
import { query, tx, audit } from './db.js';
import { schemas, hooks, ops, fail, notify } from './domain.js';
import { applyCustomFields, getModuleCustomization } from './module-customization.js';
import { financeReport, receipt } from './reports.js';
import { extraWhere, rowVisible, rowOwned } from './visibility.js';
const body = z.object({ title: z.string().min(1).max(200), detail: z.string().max(2000).optional(), status: z.number().int().min(0).max(9).optional(), data: z.record(z.string(), z.any()).optional() });
export const mapRow = (r) => ({ id: r.id, title: r.title, detail: r.detail, status: r.status, data: r.data, ownerId: r.owner_id, createdAt: r.created_at, updatedAt: r.updated_at });
const mkCtx = (q, tenant, user, mod, after) => ({ has, q, tenant, user, mod, after, notify: (n) => notify(q, tenant.id, n, after) });
const SORTS = { created: 'created_at', updated: 'updated_at', title: 'title', status: 'status' };
function where({ tenant, user, mod, kind, status, q, from, to }) {
  if (!has(user, `${mod.id}:read`)) throw fail(403, 'Forbidden');
  const p = [tenant.id, mod.id]; let w = 'tenant_id=$1 and module=$2'; const add = (sql, v) => { p.push(v); w += ' and ' + sql.replace('?', '$' + p.length); };
  if (user.ownOnly) add(mod.id === 'estate' ? `(owner_id=? or data->>'kind' in ('notice','amenity','poll'))` : 'owner_id=?', user.sub);
  if (kind) {
    const alias = String(kind);
    if (mod.id === 'pm' && alias === 'task') w += ` and data->>'kind' is null`;
    else if (mod.id === 'cms' && alias === 'page') w += ` and coalesce(data->>'kind','page')='page'`;
    else if (mod.id === 'help' && alias === 'ticket') w += ` and coalesce(data->>'kind','ticket')='ticket'`;
    else if (mod.id === 'rest' && alias === 'order') w += ` and coalesce(data->>'kind','order') in ('order','table')`;
    else if (mod.id === 'inv' && alias === 'item') w += ` and coalesce(data->>'kind','item')='item'`;
    else add(`data->>'kind'=?`, alias);
  }
  if (status !== undefined && status !== '' && !Number.isNaN(Number(status))) add('status=?', Number(status));
  if (q) { p.push('%' + String(q).replace(/[\\%_]/g, '\\$&') + '%'); w += ` and (title ilike $${p.length} or detail ilike $${p.length} or data::text ilike $${p.length})`; }
  if (from && !Number.isNaN(Date.parse(from))) add('created_at>=?', from); if (to && !Number.isNaN(Date.parse(to))) add('created_at<=?', to); w += extraWhere(user, mod.id); return { w, p };
}
export async function listPage(o) {
  const { w, p } = where(o), col = SORTS[o.sort] || 'created_at', dir = String(o.order).toLowerCase() === 'asc' ? 'asc' : 'desc', limit = Math.min(Math.max(Number(o.limit) || 500, 1), 1000), offset = Math.max(Number(o.offset) || 0, 0);
  const total = Number((await query(`select count(*)::int n from records where ${w}`, p)).rows[0].n);
  const rows = (await query(`select * from records where ${w} order by ${col} ${dir}, id limit ${limit} offset ${offset}`, p)).rows; return { items: rows.map(mapRow), total, limit, offset };
}
export const listRecords = async (o) => (await listPage(o)).items;
export async function createRecord({ tenant, user, mod, input }) {
  if (!has(user, `${mod.id}:create`)) throw fail(403, 'Forbidden');
  const b = body.parse(input), after = [];
  const row = await tx(async ({ query: q }) => {
    const rawData = b.data || {}, sch = schemas[mod.id], data = sch ? sch.parse(rawData) : rawData, status = b.status ?? 0;
    applyCustomFields(mod.id, data, rawData, await getModuleCustomization(tenant.id, mod.id, q));
    if (status >= mod.statuses.length) throw fail(400, 'Invalid status');
    const ctx = { ...mkCtx(q, tenant, user, mod, after), data, status }; await hooks[mod.id]?.create?.(ctx);
    const r = (await q('insert into records(id,tenant_id,module,title,detail,status,data,owner_id) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *', [randomUUID(), tenant.id, mod.id, b.title, b.detail || '', ctx.status, JSON.stringify(ctx.data), user.sub])).rows[0];
    await audit(q, tenant.id, { actor: user.sub, action: 'create', module: mod.id, target: r.id }); return r;
  });
  after.forEach(f => f()); return mapRow(row);
}
export async function updateRecord({ tenant, user, mod, id, input }) {
  const b = body.partial().parse(input), after = [];
  const row = await tx(async ({ query: q }) => {
    if (!has(user, `${mod.id}:update`)) throw fail(403, 'Forbidden');
    const cur = (await q('select * from records where id::text=$1 and tenant_id=$2 and module=$3 for update', [id, tenant.id, mod.id])).rows[0]; if (!cur || (user.ownOnly && cur.owner_id !== user.sub) || !rowVisible(user, cur)) throw fail(404, 'Not found');
    let data = cur.data;
    if (b.data) {
      const rawData = { ...cur.data, ...b.data };
      if (b.data.customFields) rawData.customFields = { ...(cur.data.customFields || {}), ...b.data.customFields };
      data = schemas[mod.id] ? schemas[mod.id].parse(rawData) : rawData;
      applyCustomFields(mod.id, data, rawData, await getModuleCustomization(tenant.id, mod.id, q), cur.data, Object.prototype.hasOwnProperty.call(b.data, 'customFields'));
    }
    const next = b.status ?? cur.status;
    if (cur.data.paid && b.data && ['total', 'lines', 'amount', 'rate', 'nights'].some(k => k in b.data)) throw fail(409, 'Paid records cannot change amounts');
    if (b.status != null) { if (b.status >= mod.statuses.length) throw fail(400, 'Invalid status'); if (!isAdmin(user) && b.status !== cur.status && b.status !== cur.status + 1) throw fail(409, 'Status can only move forward one step'); }
    const ctx = { ...mkCtx(q, tenant, user, mod, after), data, status: next, rec: cur }; if (b.data || b.title || b.detail) await hooks[mod.id]?.update?.(ctx);
    if (next !== cur.status) await hooks[mod.id]?.status?.(ctx);
    const r = (await q('update records set title=$1,detail=$2,status=$3,data=$4,updated_at=now() where id=$5 returning *', [b.title ?? cur.title, b.detail ?? cur.detail, ctx.status, JSON.stringify(ctx.data), cur.id])).rows[0];
    await audit(q, tenant.id, { actor: user.sub, action: 'update', module: mod.id, target: cur.id });
    if (next !== cur.status && cur.owner_id) await notify(q, tenant.id, { userId: cur.owner_id, title: `${cur.title}: ${mod.statuses[next]}` }, after); return r;
  });
  after.forEach(f => f()); return mapRow(row);
}
const ctxOf = (q) => ({ tenant: q.tenant, user: q.user, mod: q.module });
const h = (fn) => (req, res, next) => fn(req, res).catch(next);
export const resources = Router();
resources.use('/:mod', auth, moduleActive);
resources.get('/:mod/records', h(async (q, r) => {
  const [customization, page] = await Promise.all([
    getModuleCustomization(q.tenant.id, q.module.id),
    listPage({ ...ctxOf(q), ...q.query }),
  ]);
  r.json({ statuses: customization.statusLabels, ...page });
}));
resources.post('/:mod/records', h(async (q, r) => r.status(201).json(await createRecord({ ...ctxOf(q), input: q.body }))));
resources.get('/:mod/records/:rid', h(async (q, r) => {
  if (!has(q.user, `${q.module.id}:read`)) throw fail(403, 'Forbidden');
  const row = (await query('select * from records where id::text=$1 and tenant_id=$2 and module=$3', [q.params.rid, q.tenant.id, q.module.id])).rows[0];
  if (!row || !rowVisible(q.user, row) || !rowOwned(q.user, row)) return r.status(404).json({ title: 'Not found', status: 404 });
  r.json(mapRow(row));
}));
resources.patch('/:mod/records/:rid', modPerm('update'), h(async (q, r) => r.json(await updateRecord({ ...ctxOf(q), id: q.params.rid, input: q.body }))));
export async function deleteRecord({ tenant, user, mod, id }) {
  if (!has(user, `${mod.id}:delete`)) throw fail(403, 'Forbidden');
  const after = [];
  await tx(async ({ query: q }) => {
    const rec = (await q('select * from records where id::text=$1 and tenant_id=$2 and module=$3 for update', [id, tenant.id, mod.id])).rows[0]; if (!rec || !rowVisible(user, rec)) throw fail(404, 'Not found');
    if (rec.data.paid) throw fail(409, 'Paid records cannot be deleted'); if (mod.id === 'hosp' && rec.data.kind === 'patient' && rec.status === 1) throw fail(409, 'Admitted patients cannot be deleted');
    await hooks[mod.id]?.remove?.({ ...mkCtx(q, tenant, user, mod, after), rec }); await q('delete from records where id=$1', [rec.id]); await audit(q, tenant.id, { actor: user.sub, action: 'delete', module: mod.id, target: rec.id });
  });
  after.forEach(f => f());
}
resources.delete('/:mod/records/:rid', modPerm('delete'), h(async (q, r) => { await deleteRecord({ ...ctxOf(q), id: q.params.rid }); r.status(204).end(); }));
resources.get('/pm/progress', h(async (q, r) => {
  const [taskPage, sheetPage] = await Promise.all([
    listPage({ ...ctxOf(q), limit: 1000, sort: 'title', order: 'asc' }),
    listPage({ ...ctxOf(q), kind: 'timesheet', limit: 1000, sort: 'created', order: 'asc' }),
  ]);
  const tasks = taskPage.items.filter(item => !item.data.kind);
  const sheets = sheetPage.items;
  const taskById = new Map(tasks.map(task => [task.id, task]));
  const done = new Set(tasks.filter(task => task.status === 2).map(task => task.id));
  const hoursByTask = new Map();
  const hoursByDate = new Map();
  for (const sheet of sheets) {
    hoursByTask.set(sheet.data.task, (hoursByTask.get(sheet.data.task) || 0) + Number(sheet.data.hours || 0));
    hoursByDate.set(sheet.data.date, (hoursByDate.get(sheet.data.date) || 0) + Number(sheet.data.hours || 0));
  }
  const taskHours = tasks.map(task => {
    const loggedH = Number(hoursByTask.get(task.id) || 0);
    const estimateH = Number(task.data.estimateH || 0);
    const dependency = task.data.dependsOn ? taskById.get(task.data.dependsOn) : null;
    return {
      id: task.id, title: task.title, status: task.status, assignee: task.data.assignee || '',
      priority: task.data.priority || 'normal', milestone: task.data.milestone || '',
      startDate: task.data.startDate || null, dueDate: task.data.dueDate || null,
      estimateH: estimateH || null, loggedH,
      remainingH: estimateH ? Math.max(0, estimateH - loggedH) : null,
      percent: estimateH ? Math.round(100 * loggedH / estimateH) : null,
      overBudget: estimateH > 0 && loggedH > estimateH,
      blockedBy: dependency && dependency.status !== 2 ? dependency.title : null,
    };
  });
  const plannedHours = taskHours.reduce((sum, task) => sum + (task.estimateH || 0), 0);
  const loggedHours = sheets.reduce((sum, sheet) => sum + Number(sheet.data.hours || 0), 0);
  const blocked = taskHours.filter(task => task.status < 2 && task.blockedBy).length;
  const overdue = taskHours.filter(task => task.status !== 2 && task.dueDate && task.dueDate < new Date().toISOString().slice(0, 10)).length;
  const dailyHours = [...hoursByDate].sort(([a], [b]) => a.localeCompare(b)).slice(-14).map(([date, hours]) => ({ date, hours }));
  r.json({
    total: tasks.length, done: done.size,
    percent: tasks.length ? Math.round(100 * done.size / tasks.length) : 0,
    blocked, overdue, unassigned: tasks.filter(task => !task.data.assignee).length,
    plannedHours, loggedHours, remainingHours: Math.max(0, plannedHours - loggedHours),
    timesheets: sheets.length, dailyHours, tasks: taskHours,
  });
}));
resources.post('/dms/records/:rid/version', requirePerm('dms:create'), h(async (q, r) => {
  const cur = (await listRecords(ctxOf(q))).find(x => x.id === q.params.rid);
  if (!cur) return r.status(404).json({ title: 'Not found', status: 404 });
  const data = { ...cur.data, version: (cur.data.version || 1) + 1, previousId: cur.id };
  for (const key of ['checksum', 'text', 'file', 'approvals', 'lockedBy', 'autoTags', 'wordCount', 'sensitive', 'autoClassified', 'favorites', 'recycled', 'recycledAt', 'recycledBy', 'restoredAt', 'restoredBy']) delete data[key];
  r.status(201).json(await createRecord({ ...ctxOf(q), input: { title: cur.title, detail: cur.detail, data } }));
}));

// ---- production-depth features shared by every module ----
const csvCell = (v) => { let t = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
resources.get('/:mod/export.csv', h(async (q, r) => {
  const { items } = await listPage({ ...ctxOf(q), ...q.query, limit: 1000, offset: 0 }), keys = [...new Set(items.flatMap(i => Object.keys(i.data || {})))];
  const head = ['id', 'title', 'detail', 'status', 'statusLabel', 'createdAt', 'updatedAt', ...keys.map(k => 'data.' + k)];
  const lines = items.map(i => [i.id, i.title, i.detail, i.status, q.module.statuses[i.status], i.createdAt instanceof Date ? i.createdAt.toISOString() : i.createdAt, i.updatedAt instanceof Date ? i.updatedAt.toISOString() : i.updatedAt, ...keys.map(k => i.data[k])].map(csvCell).join(','));
  await audit(query, q.tenant.id, { actor: q.user.sub, action: 'export', module: q.module.id, meta: { rows: items.length } });
  r.setHeader('content-type', 'text/csv; charset=utf-8'); r.setHeader('content-disposition', `attachment; filename="${q.module.id}-export.csv"`); r.send([head.map(csvCell).join(','), ...lines].join('\r\n'));
}));
resources.post('/:mod/import', modPerm('create'), h(async (q, r) => {
  const rows = z.array(z.any()).max(500).parse(q.body?.rows), results = [];
  for (const [i, row] of rows.entries()) { try { const rec = await createRecord({ ...ctxOf(q), input: row }); results.push({ row: i, ok: true, id: rec.id }); } catch (e) { if (e.status === 500 || !(e.status || e.name === 'ZodError')) throw e; results.push({ row: i, ok: false, error: e.name === 'ZodError' ? 'Validation failed' : e.message }); } }
  r.json({ imported: results.filter(x => x.ok).length, failed: results.filter(x => !x.ok).length, results });
}));
const visible = async (q) => { const x = (await listPage({ ...ctxOf(q), limit: 1000, q: undefined })).items.find(i => i.id === q.params.rid); return x; };
const recOf = async (q) => { if (!has(q.user, `${q.module.id}:read`)) throw fail(403, 'Forbidden');
  const x = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module=$3`, [q.params.rid, q.tenant.id, q.module.id])).rows[0]; if (!x || !rowVisible(q.user, x) || !rowOwned(q.user, x)) throw fail(404, 'Not found'); return x; };
resources.get('/:mod/records/:rid/comments', h(async (q, r) => { await recOf(q); r.json((await query('select id,author,text,created_at "createdAt" from record_comments where tenant_id=$1 and record_id::text=$2 order by created_at', [q.tenant.id, q.params.rid])).rows); }));
resources.post('/:mod/records/:rid/comments', h(async (q, r) => {
  const rec = await recOf(q), b = z.object({ text: z.string().trim().min(1).max(2000) }).parse(q.body), after = [];
  const c = await tx(async ({ query: x }) => { const row = (await x('insert into record_comments(id,tenant_id,record_id,user_id,author,text) values ($1,$2,$3,$4,$5,$6) returning id,author,text,created_at "createdAt"', [randomUUID(), q.tenant.id, rec.id, q.user.sub, q.user.name, b.text])).rows[0];
    if (rec.owner_id && rec.owner_id !== q.user.sub) await notify(x, q.tenant.id, { userId: rec.owner_id, title: `New comment on ${rec.title}`, body: b.text.slice(0, 120) }, after);
    await hooks[q.module.id]?.commented?.({ q: x.query ? x.query : x, tenant: q.tenant, user: q.user, mod: q.module, rec, after }); return row; });
  after.forEach(f => f()); r.status(201).json(c); }));
resources.get('/:mod/records/:rid/history', h(async (q, r) => { await recOf(q); r.json((await query(`select a.at, coalesce(u.name,'system') actor, a.action, a.meta from audit a left join users u on u.id::text=a.actor where a.tenant_id=$1 and a.target=$2 order by a.id`, [q.tenant.id, q.params.rid])).rows); }));
resources.get('/fin/reports/:name', requirePerm('fin:read'), h(async (q, r) => r.json(await financeReport(q.tenant.id, q.params.name, q.query))));
resources.get('/pos/records/:rid/receipt', requirePerm('pos:read'), h(async (q, r) => { const own = q.user.ownOnly ? ' and owner_id=$3' : '', p = [q.params.rid, q.tenant.id]; if (own) p.push(q.user.sub);
  const sale = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module='pos'${own}`, p)).rows[0]; if (!sale) throw fail(404, 'Not found'); r.json(await receipt(q.tenant.id, sale)); }));
// module-specific operations
resources.get('/hotel/availability', h(async (q, r) => r.json(await ops.availability(q.tenant.id, q.query.from, q.query.to))));
resources.post('/inv/adjust', requirePerm('inv:update'), h(async (q, r) => r.json(await ops.adjust(tx, q.tenant.id, String(q.body.sku), q.body.delta))));
resources.post('/pharm/dispense', requirePerm('pharm:update'), h(async (q, r) => r.json(await ops.dispense(tx, q.tenant.id, String(q.body.batchId), q.body.qty, q.user))));
resources.get('/hosp/fhir/Patient/:rid', requirePerm('hosp:read'), h(async (q, r) => {
  const p = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module='hosp' and data->>'kind'='patient'`, [q.params.rid, q.tenant.id])).rows[0]; if (!p) return r.status(404).json({ resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'not-found' }] });
  r.type('application/fhir+json').json({ resourceType: 'Patient', id: p.id, active: p.status !== 2, name: [{ text: p.title }], gender: p.data.gender || 'unknown', ...(p.data.dob && { birthDate: p.data.dob }) }); }));
