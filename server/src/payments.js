// Payments: Paystack (live) or sandbox (non-production). Money is always in minor units (kobo/cents). Webhooks are HMAC-verified and idempotent.
import { Router } from 'express';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { auth, modPerm } from './middleware.js';
import { canAny, has } from './authz.js';
import { query, tx, audit } from './db.js';
import { notify } from './notify.js';
import { byId } from './modules.js';
import { fail, hooks } from './domain.js';
const h = (fn) => (req, res, next) => fn(req, res).catch(next);
export async function settle(reference) {
  const after = [];
  const r = await tx(async ({ query: q }) => {
    const p = (await q(`update payments set status='success', settled_at=now() where provider_ref=$1 and status='pending' returning *`, [reference])).rows[0]; if (!p) return null; // already settled: idempotent
    const rec = (await q('select * from records where id=$1 for update', [p.record_id])).rows[0]; const paidStatus = p.module === 'pos' ? 1 : p.module === 'fin' ? 2 : null;
    await q('update records set status=coalesce($1,status), data=jsonb_set(data,\'{paid}\',\'true\'), updated_at=now() where id=$2', [paidStatus, rec.id]);
    await hooks[p.module]?.paid?.({ q, tenant: { id: p.tenant_id }, mod: { id: p.module }, rec });
    await audit(q, p.tenant_id, { action: 'payment.success', module: p.module, target: rec.id, meta: { reference, amount: p.amount_minor } });
    if (rec.owner_id) await notify(q, p.tenant_id, { userId: rec.owner_id, title: 'Payment received', body: `${rec.title} — ${(p.amount_minor / 100).toFixed(2)} ${p.currency}`, email: true }, after); return p; });
  after.forEach(f => f()); return r;
}
export const payments = Router();
payments.post('/payments/initialize', auth, h(async (req, res) => {
  const { module, recordId } = req.body || {}; if (!byId[module]) throw fail(404, 'Unknown module');
  if (!has(req.user, `${module}:read`)) throw fail(403, 'Forbidden');
  const own = req.user.ownOnly ? ' and owner_id=$4' : '', args = [recordId, req.tenant.id, module]; if (own) args.push(req.user.sub);
  const rec = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module=$3${own}`, args)).rows[0]; if (!rec) throw fail(404, 'Record not found');
  const amount = rec.data.total; if (!Number.isInteger(amount) || amount <= 0) throw fail(422, 'Record has no payable total'); if (rec.data.paid) throw fail(409, 'Already paid');
  const reference = 'oes_' + randomUUID().replace(/-/g, ''), currency = process.env.CURRENCY || 'NGN'; let url, provider;
  if (process.env.OES_MODE === 'local') { provider = 'manual'; url = null; } // no cloud: staff confirm cash/transfer/terminal payments at the counter
  else if (process.env.PAYSTACK_SECRET) { provider = 'paystack'; const email = (await query('select email from users where id=$1', [req.user.sub])).rows[0].email;
    const r = await fetch('https://api.paystack.co/transaction/initialize', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.PAYSTACK_SECRET, 'content-type': 'application/json' }, body: JSON.stringify({ email, amount, currency, reference }) });
    const j = await r.json(); if (!j.status) throw fail(502, 'Payment provider error'); url = j.data.authorization_url; }
  else if (process.env.NODE_ENV !== 'production') { provider = 'sandbox'; url = 'sandbox://pay/' + reference; } else throw fail(503, 'Payments not configured');
  await query('insert into payments(id,tenant_id,module,record_id,amount_minor,currency,provider,provider_ref) values ($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), req.tenant.id, module, rec.id, amount, currency, provider, reference]);
  res.status(201).json({ reference, amount, currency, provider, authorizationUrl: url });
}));
payments.post('/payments/sandbox/confirm', auth, h(async (req, res) => {
  if (!canAny(req.user, 'update')) throw fail(403, 'Forbidden');
  if (process.env.NODE_ENV === 'production') throw fail(404, 'Not found');
  const p = (await query('select tenant_id from payments where provider_ref=$1 and provider=$2', [req.body?.reference, 'sandbox'])).rows[0]; if (!p || p.tenant_id !== req.tenant.id) throw fail(404, 'Unknown reference');
  res.json({ settled: !!(await settle(req.body.reference)) }); }));
payments.post('/:mod/records/:rid/pay-cash', auth, h(async (req, res) => {
  if (!has(req.user, `${req.params.mod}:update`)) throw fail(403, 'Forbidden');
  if (!byId[req.params.mod] || !req.tenant.active.includes(req.params.mod)) throw fail(404, 'Unknown module');
  const rec = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module=$3`, [req.params.rid, req.tenant.id, req.params.mod])).rows[0]; if (!rec) throw fail(404, 'Not found'); if (!(rec.data.total > 0)) throw fail(422, 'Record has no payable total'); if (rec.data.paid) throw fail(409, 'Already paid');
  const reference = 'cash_' + randomUUID().replace(/-/g, ''); await query('insert into payments(id,tenant_id,module,record_id,amount_minor,currency,provider,provider_ref) values ($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), req.tenant.id, req.params.mod, rec.id, rec.data.total, process.env.CURRENCY || 'NGN', 'cash', reference]);
  await settle(reference); res.json({ paid: true, reference }); }));
export async function paystackWebhook(req, res) { // mounted with express.raw BEFORE the json parser
  const secret = process.env.PAYSTACK_SECRET; if (!secret) return res.status(503).end();
  const sig = Buffer.from(String(req.headers['x-paystack-signature'] || ''), 'utf8'), exp = Buffer.from(createHmac('sha512', secret).update(req.body).digest('hex'), 'utf8');
  if (sig.length !== exp.length || !timingSafeEqual(sig, exp)) return res.status(401).end();
  const ev = JSON.parse(req.body.toString('utf8'));
  if (ev.event === 'charge.success') { const p = (await query('select amount_minor from payments where provider_ref=$1', [ev.data.reference])).rows[0]; if (p && Number(p.amount_minor) === Number(ev.data.amount)) await settle(ev.data.reference); }
  res.status(200).json({ received: true }); }
