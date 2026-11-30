// Proactive insights, analytics overview and global search - all computed from this server's own database.
import { Router } from 'express';
import { auth } from './middleware.js';
import { has } from './authz.js';
import { query } from './db.js';
import { MODULES, byId } from './modules.js';
const h = (fn) => (req, res, next) => fn(req, res).catch(next);
const today = () => new Date().toISOString().slice(0, 10), plus = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
export async function computeInsights(tid, active) {
  const on = (m) => active.includes(m), one = async (sql, p = []) => (await query(sql, [tid, ...p])).rows[0] || {}, out = [];
  const add = (module, severity, icon, title, detail) => out.push({ module, severity, icon, title, detail });
  if (on('inv')) { const n = (await one(`select count(*)::int n from records where tenant_id=$1 and module='inv' and (data->>'kind' is null or data->>'kind'='item') and (data->>'qty')::int <= (data->>'reorderAt')::int`)).n; if (n) add('inv', 'warn', '📦', `${n} item(s) need restocking`, 'Stock is at or below the reorder level.'); }
  if (on('lib')) { const n = (await one(`select count(*)::int n from records where tenant_id=$1 and module='lib' and data->>'kind'='loan' and status=1 and data->>'due'<$2`, [today()])).n; if (n) add('lib', 'warn', '📚', `${n} overdue loan(s)`, 'Fines are accruing daily.'); }
  if (on('pharm')) { const r = await one(`select count(*) filter (where data->>'expiry'<$2)::int expired, count(*) filter (where data->>'expiry'>=$2 and data->>'expiry'<=$3)::int soon from records where tenant_id=$1 and module='pharm' and (data->>'qty')::int>0`, [today(), plus(90)]);
    if (r.expired) add('pharm', 'warn', '💊', `${r.expired} expired batch(es) in stock`, 'Quarantine and dispose; dispensing is blocked.'); if (r.soon) add('pharm', 'info', '💊', `${r.soon} batch(es) expire within 90 days`, 'Plan promotions or returns.'); }
  if (on('fin')) { const r = await one(`select count(*)::int n, coalesce(sum((data->>'total')::bigint),0)::bigint s from records where tenant_id=$1 and module='fin' and data->>'kind'='invoice' and status<2 and coalesce(data->>'paid','false')<>'true'`); if (r.n) add('fin', 'warn', '💰', `${r.n} unpaid invoice(s)`, `Outstanding: ${(Number(r.s) / 100).toFixed(2)}`); }
  if (on('help')) { const n = (await one(`select count(*)::int n from records where tenant_id=$1 and module='help' and status<2 and data->>'slaDue'<$2`, [new Date().toISOString()])).n; if (n) add('help', 'warn', '🎧', `${n} ticket(s) past SLA`, 'Escalate or reassign.'); }
  if (on('hotel')) { const r = await one(`select count(*) filter (where data->>'kind'='room')::int rooms, count(*) filter (where data->>'kind'='reservation' and status<2 and data->>'checkIn'<=$2 and data->>'checkOut'>$2)::int occ from records where tenant_id=$1 and module='hotel'`, [today()]); if (r.rooms) add('hotel', 'info', '🏨', `Occupancy today: ${Math.round(100 * r.occ / r.rooms)}%`, `${r.occ} of ${r.rooms} rooms occupied.`); }
  if (on('hosp')) { const r = await one(`select count(*) filter (where data->>'kind'='bed')::int beds, count(*) filter (where data->>'kind'='patient' and status=1)::int adm from records where tenant_id=$1 and module='hosp'`); if (r.beds) add('hosp', r.adm >= r.beds ? 'warn' : 'info', '🏥', `Bed occupancy: ${Math.round(100 * r.adm / r.beds)}%`, `${r.adm} admitted, ${r.beds} beds.`); }
  if (on('re')) { const n = (await one(`select count(*)::int n from records where tenant_id=$1 and module='re' and data->>'kind'='lease' and data->>'end'>=$2 and data->>'end'<=$3`, [today(), plus(60)])).n; if (n) add('re', 'info', '🏠', `${n} lease(s) end within 60 days`, 'Start renewals.'); }
  if (on('fleet')) { const n = (await one(`select count(*)::int n from records where tenant_id=$1 and module='fleet' and data->>'kind'='vehicle' and (data->>'odometer')::int-(data->>'lastService')::int >= 0.9*(data->>'serviceEvery')::int`)).n; if (n) add('fleet', 'warn', '🚚', `${n} vehicle(s) near service`, 'Book maintenance.'); }
  if (on('pm')) { const t = (await query(`select id,status,data from records where tenant_id=$1 and module='pm'`, [tid])).rows, done = new Set(t.filter(x => x.status === 2).map(x => x.id)); const b = t.filter(x => x.status === 0 && x.data.dependsOn && !done.has(x.data.dependsOn)).length; if (b) add('pm', 'info', '📋', `${b} task(s) blocked`, 'Finish their dependencies first.'); }
  if (on('crm')) { const v = Number((await one(`select coalesce(sum((data->>'weighted')::bigint),0)::bigint v from records where tenant_id=$1 and module='crm' and data->>'kind'='deal' and status<2`)).v); if (v) add('crm', 'good', '🤝', `Pipeline value ${v.toLocaleString()}`, 'Probability-weighted open deals.'); }
  if (on('hr')) { const r = await one(`select count(*) filter (where data->>'kind'='employee' and status>=1)::int emp, count(*) filter (where data->>'kind'='payroll' and data->>'month'=$2)::int run from records where tenant_id=$1 and module='hr'`, [today().slice(0, 7)]); if (r.emp && !r.run) add('hr', 'info', '👥', 'Payroll not yet run this month', `${r.emp} active employee(s).`); }
  if (on('estate')) { const a = await one(`select count(distinct data->>'unit')::int units, coalesce(sum((data->>'total')::bigint),0)::bigint s from records where tenant_id=$1 and module='estate' and data->>'kind'='levy' and coalesce(data->>'paid','false')<>'true' and data->>'dueDate'<$2`, [today()]); if (a.units) add('estate', 'warn', '🏘️', `${a.units} unit(s) in arrears`, `Outstanding service charges: ${(Number(a.s) / 100).toFixed(2)}`);
    const w = await one(`select count(*) filter (where data->>'kind'='request' and status<2)::int open, count(*) filter (where data->>'kind'='visitor' and status=1)::int inside from records where tenant_id=$1 and module='estate'`); if (w.open) add('estate', 'info', '🛠️', `${w.open} open work order(s)`, 'Assign vendors and track the SLA.'); if (w.inside) add('estate', 'info', '🚪', `${w.inside} visitor(s) on site`, 'Check-out at the gate when they leave.'); }
  return out;
}
export const insights = Router();
insights.get('/insights', auth, h(async (q, r) => r.json(q.user.ownOnly ? [] : await computeInsights(q.tenant.id, q.tenant.active.filter(m => has(q.user, m + ':read'))))));
insights.get('/analytics/overview', auth, h(async (q, r) => {
  if (q.user.ownOnly) return r.json({ modules: [], revenue: { amountMinor: 0 }, activity: [] });
  const c = (await query(`select module, count(*)::int n from records where tenant_id=$1 group by module`, [q.tenant.id])).rows, cm = Object.fromEntries(c.map(x => [x.module, x.n]));
  const rev = (await query(`select coalesce(sum(amount_minor),0)::bigint s, count(*)::int n from payments where tenant_id=$1 and status='success'`, [q.tenant.id])).rows[0];
  const act = (await query(`select to_char(at,'YYYY-MM-DD') as d, count(*)::int n from audit where tenant_id=$1 and at > now() - interval '7 days' group by 1 order by 1`, [q.tenant.id])).rows;
  r.json({ modules: MODULES.filter(m => q.tenant.active.includes(m.id) && has(q.user, m.id + ':read')).map(m => ({ id: m.id, name: m.name, icon: m.icon, count: cm[m.id] || 0 })), revenue: { amountMinor: Number(rev.s), payments: rev.n }, activity: act.map(a => ({ day: a.d, count: a.n })) });
}));
insights.get('/search', auth, h(async (q, r) => {
  const term = String(q.query.q || '').trim(); if (term.length < 2) return r.json([]);
  const mods = MODULES.filter(m => q.tenant.active.includes(m.id) && has(q.user, m.id + ':read')).map(m => m.id); if (!mods.length) return r.json([]);
  const p = [q.tenant.id, '%' + term.replace(/[\\%_]/g, '\\$&') + '%', ...mods], ph = mods.map((_, i) => '$' + (i + 3)).join(',');
  let sql = `select module,id,title,detail from records where tenant_id=$1 and module in (${ph}) and (title ilike $2 or detail ilike $2 or data::text ilike $2)`; if (q.user.ownOnly) { p.push(q.user.sub); sql += ` and owner_id=$${p.length}`; }
  r.json((await query(sql + ' order by updated_at desc limit 25', p)).rows.map(x => ({ ...x, moduleName: byId[x.module].name, icon: byId[x.module].icon })));
}));
