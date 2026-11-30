import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.js';
let t; test.before(async () => { t = await boot(); }); test.after(async () => { await t.stop(); });

test('Helpdesk: knowledge-base deflection and first-response tracking', async () => {
  const { call, reg, staffOf, mk, get } = t, a = await reg('desk'), c = (await call('/api/v1/auth/register', { method: 'POST', body: { tenant: 'desk', email: 'c@x.io', password: 'password123' } })).json;
  await mk('help', a.token, 'Password reset', { kind: 'article', body: 'To reset your password open Settings and choose Reset password.' }); assert.equal((await mk('help', c.token, 'Mine', { kind: 'article', body: 'hack' })).status, 403, 'customers cannot write articles');
  const sg = (await call('/api/v1/help/suggest?q=reset password', { token: c.token })).json; assert.equal(sg[0].title, 'Password reset'); assert.match(sg[0].snippet, /<<.*>>/);
  const tk = (await mk('help', c.token, 'Cannot log in', { priority: 'normal' })).json; const say = (tok, text) => call(`/api/v1/help/records/${tk.id}/comments`, { method: 'POST', token: tok, body: { text } });
  await say(c.token, 'Please help'); assert.equal((await get('help', tk.id, a.token)).data.firstResponseAt, undefined); await say(a.token, 'Looking now'); const r = await get('help', tk.id, a.token); assert.ok(r.data.firstResponseAt); assert.equal(typeof r.data.firstResponseMinutes, 'number');
});

test('Events: paid tickets and one-time check-in codes', async () => {
  const { call, reg, mk, payCash } = t, a = await reg('evt2'), ev = (await mk('evt', a.token, 'Gala', { kind: 'event', capacity: 5, price: 5000 })).json, free = (await mk('evt', a.token, 'Meetup', { kind: 'event', capacity: 5 })).json;
  const tk = (await mk('evt', a.token, 'T1', { kind: 'ticket', event: ev.id, holder: 'Ada' })).json; assert.match(tk.data.code, /^[0-9A-F]{8}$/); assert.equal(tk.data.total, 5000); const ci = (code) => call('/api/v1/evt/checkin', { method: 'POST', token: a.token, body: { code } });
  assert.equal((await ci(tk.data.code)).status, 409, 'unpaid'); await payCash('evt', tk.id, a.token); assert.equal((await ci(tk.data.code.toLowerCase())).json.holder, 'Ada'); assert.equal((await ci(tk.data.code)).status, 409, 'already used'); assert.equal((await ci('ZZZZZZZZ')).status, 404);
  const f = (await mk('evt', a.token, 'T2', { kind: 'ticket', event: free.id, holder: 'Bo' })).json; assert.equal(f.data.total, undefined); assert.equal((await ci(f.data.code)).status, 200);
});

test('Real estate: monthly rent runs, arrears, maintenance', async () => {
  const { call, reg, mk, payCash } = t, a = await reg('re2'), p = (await mk('re', a.token, 'Flat', { kind: 'property', address: '1 Main', rent: 100000 })).json; await mk('re', a.token, 'Lease', { kind: 'lease', property: p.id, tenant: 'Tayo', start: '2020-01-01', end: '2020-12-31' });
  const run = (m) => call('/api/v1/re/rent-run', { method: 'POST', token: a.token, body: { month: m } }); assert.deepEqual([(await run('2020-03')).json.created, (await run('2020-03')).json.skipped], [1, 1]); assert.equal((await run('2021-03')).json.created, 0, 'no lease in that month');
  const ar = (await call('/api/v1/re/arrears', { token: a.token })).json; assert.deepEqual([ar.count, ar.totalOutstanding], [1, 100000]); await payCash('re', ar.items[0].id, a.token); assert.equal((await call('/api/v1/re/arrears', { token: a.token })).json.count, 0);
  assert.equal((await mk('re', a.token, 'Leak', { kind: 'maintenance', property: '00000000-0000-0000-0000-000000000000', issue: 'Leak' })).status, 422); assert.equal((await mk('re', a.token, 'Leak', { kind: 'maintenance', property: p.id, issue: 'Leaking tap' })).status, 201);
});

test('Fleet: licence checks, odometer integrity, fuel efficiency, services', async () => {
  const { reg, mk, list } = t, a = await reg('fleet2'); const v = (await mk('fleet', a.token, 'Truck', { kind: 'vehicle', plate: 'LAG-9', odometer: 5000 })).json; await mk('fleet', a.token, 'Old', { kind: 'driver', name: 'Old Driver', licenseExpiry: '2020-01-01' });
  assert.equal((await mk('fleet', a.token, 'Trip', { kind: 'trip', plate: 'LAG-9', driver: 'Old Driver', distanceKm: 10 })).status, 409, 'licence expired'); assert.equal((await mk('fleet', a.token, 'F', { kind: 'fuel', plate: 'LAG-9', litres: 10, cost: 1, odometer: 4000 })).status, 409, 'odometer went backwards'); assert.equal((await mk('fleet', a.token, 'F', { kind: 'fuel', plate: 'NOPE', litres: 10, cost: 1, odometer: 9 })).status, 422);
  const f1 = (await mk('fleet', a.token, 'F1', { kind: 'fuel', plate: 'LAG-9', litres: 40, cost: 8000, odometer: 5400 })).json; assert.equal(f1.data.kmPerLitre, undefined); const f2 = (await mk('fleet', a.token, 'F2', { kind: 'fuel', plate: 'LAG-9', litres: 40, cost: 8000, odometer: 5800 })).json; assert.equal(f2.data.kmPerLitre, 10);
  await mk('fleet', a.token, 'Service', { kind: 'service', plate: 'LAG-9', odometer: 5800, notes: 'Oil' }); const veh = (await list('fleet', a.token, '?kind=vehicle'))[0]; assert.deepEqual([veh.data.odometer, veh.data.lastService], [5800, 5800]);
});

test('Manufacturing: quality gate, yield and scrap, costing; Membership: recurring pledges; Estate-style checks of shared inventory', async () => {
  const { call, reg, mk, patch, list, payCash } = t, a = await reg('fact'); await mk('inv', a.token, 'Wood', { sku: 'WOOD', qty: 100, price: 0, cost: 100 }); await mk('mfg', a.token, 'BOM', { kind: 'bom', product: 'CHAIR', components: [{ sku: 'WOOD', qty: 3 }], qcRequired: true });
  const wo = (await mk('mfg', a.token, 'WO-1', { kind: 'workorder', product: 'CHAIR', qty: 10 })).json; const run = await patch('mfg', wo.id, a.token, { status: 1 }); assert.equal(run.json.data.materialCost, 3000); const inv = () => list('inv', a.token).then(x => Object.fromEntries(x.filter(i => !i.data.kind).map(i => [i.data.sku, i.data])));
  assert.equal((await inv()).WOOD.qty, 70); assert.equal((await patch('mfg', wo.id, a.token, { status: 2 })).status, 409, 'QC required'); await mk('mfg', a.token, 'QC', { kind: 'qc', workorder: wo.id, passed: true });
  const done = await patch('mfg', wo.id, a.token, { status: 2, data: { produced: 9 } }); assert.deepEqual([done.json.data.scrap, done.json.data.unitCost], [1, 333]); const now = await inv(); assert.deepEqual([now.CHAIR.qty, now.CHAIR.cost], [9, 333]);
  await mk('mem', a.token, 'Ngozi', { kind: 'member', email: 'n@m.io' }); await mk('mem', a.token, 'Pledge', { kind: 'pledge', member: 'n@m.io', amount: 60000 }); assert.equal((await mk('mem', a.token, 'Pledge', { kind: 'pledge', member: 'who@m.io', amount: 1 })).status, 422);
  const pr = (m) => call('/api/v1/mem/pledge-run', { method: 'POST', token: a.token, body: { month: m } }); assert.deepEqual([(await pr('2030-01')).json.created, (await pr('2030-01')).json.skipped], [1, 1]); const don = (await list('mem', a.token, '?kind=donation'))[0]; assert.equal(don.data.total, 60000);
  await payCash('mem', don.id, a.token); const m = (await list('mem', a.token, '?kind=member'))[0]; assert.deepEqual([m.data.totalGiven, m.data.tier], [60000, 'bronze']); assert.equal((await mk('mem', a.token, 'G', { kind: 'group', name: 'Choir' })).status, 201); assert.equal((await mk('mem', a.token, 'G2', { kind: 'group', name: 'choir' })).status, 409);
});
