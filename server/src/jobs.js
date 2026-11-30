// Background jobs: scheduled publishing, SLA escalation, overdue-loan notices. Safe to run repeatedly.
import { query } from './db.js';
import { notify } from './notify.js';
export async function runJobs() {
  const out = { cmsPublished: 0, ticketsEscalated: 0, loanNotices: 0, levyReminders: 0, requestsEscalated: 0 }, today = new Date().toISOString().slice(0, 10), now = new Date().toISOString(), after = [];
  out.cmsPublished = (await query(`update records set status=2, data=data||jsonb_build_object('publishedAt',$1::text), updated_at=now() where module='cms' and status=1 and data->>'publishAt'<=$1 returning id`, [today])).rows.length;
  const tickets = (await query(`select id,tenant_id,title from records where module='help' and status<2 and data->>'kind' is null and data->>'slaDue'<$1 and coalesce(data->>'escalated','false')<>'true'`, [now])).rows;
  for (const t of tickets) { await query(`update records set data=data||'{"escalated":true,"priority":"urgent"}'::jsonb, updated_at=now() where id=$1`, [t.id]); await notify(query, t.tenant_id, { title: `SLA breached: ${t.title}`, body: 'Ticket escalated to urgent' }, after); out.ticketsEscalated++; }
  const loans = (await query(`select id,tenant_id,title,owner_id from records where module='lib' and data->>'kind'='loan' and status=1 and data->>'due'<$1 and coalesce(data->>'overdueNotified','false')<>'true'`, [today])).rows;
  for (const l of loans) { await query(`update records set data=data||'{"overdueNotified":true}'::jsonb where id=$1`, [l.id]); if (l.owner_id) await notify(query, l.tenant_id, { userId: l.owner_id, title: `Overdue: ${l.title}`, body: 'Please return the item; fines accrue daily.' }, after); out.loanNotices++; }
  const levies = (await query(`select id,tenant_id,title,data from records where module='estate' and data->>'kind'='levy' and coalesce(data->>'paid','false')<>'true' and data->>'dueDate'<$1 and coalesce(data->>'dunned','false')<>'true'`, [today])).rows;
  for (const l of levies) { await query(`update records set data=data||'{"dunned":true}'::jsonb where id=$1`, [l.id]);
    const us = (await query(`select u.id from records r join users u on u.tenant_id=r.tenant_id and lower(u.email)=lower(r.data->>'email') where r.tenant_id=$1 and r.module='estate' and r.data->>'kind'='resident' and r.data->>'unit'=$2`, [l.tenant_id, l.data.unit])).rows;
    for (const u of us) await notify(query, l.tenant_id, { userId: u.id, title: `Payment reminder: ${l.title}`, body: 'This service charge is overdue.' }, after); out.levyReminders++; }
  const reqs = (await query(`select id,tenant_id,title from records where module='estate' and data->>'kind'='request' and status<2 and data->>'slaDue'<$1 and coalesce(data->>'escalated','false')<>'true'`, [now])).rows;
  for (const q of reqs) { await query(`update records set data=data||'{"escalated":true}'::jsonb where id=$1`, [q.id]); await notify(query, q.tenant_id, { title: `Work order overdue: ${q.title}`, body: 'SLA breached' }, after); out.requestsEscalated++; }
  after.forEach(f => f()); return out;
}
export function startJobs() { const every = Number(process.env.OES_JOBS_MINUTES || 15) * 6e4; setInterval(() => runJobs().catch(e => console.error('jobs failed', e.message)), every).unref(); }
