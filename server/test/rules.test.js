import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { init, close } from '../src/db.js';
import { createApp } from '../src/index.js';
process.env.BCRYPT_ROUNDS = '4';
let base, server;
const call = async (path, { method = 'GET', token, body } = {}) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) }); const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; } return { status: r.status, json }; };
const reg = async (tenant, email, name) => (await call('/api/v1/auth/register', { method: 'POST', body: { tenant, email, password: 'password123', name } })).json;
const mk = (mod, token, title, data, status) => call(`/api/v1/${mod}/records`, { method: 'POST', token, body: { title, data, status } });
const patch = (mod, id, token, body) => call(`/api/v1/${mod}/records/${id}`, { method: 'PATCH', token, body });
const get = async (mod, id, token) => (await call(`/api/v1/${mod}/records/${id}`, { token })).json;
test.before(async () => { await init(); server = http.createServer(createApp()); await new Promise(r => server.listen(0, r)); base = 'http://localhost:' + server.address().port; });
test.after(async () => { server.closeAllConnections?.(); server.close(); await close(); });

test('CRM deals, DMS four-eyes + immutability + retention + versions', async () => {
  const a = await reg('biz', 'a@biz.io', 'Ada'); const staff = (await call('/api/v1/users', { method: 'POST', token: a.token, body: { email: 's@biz.io', password: 'password123', name: 'Sam', role: 'staff' } })); assert.equal(staff.status, 201);
  const s = (await call('/api/v1/auth/login', { method: 'POST', body: { tenant: 'biz', email: 's@biz.io', password: 'password123' } })).json;
  assert.equal((await mk('crm', a.token, 'Bola', { kind: 'contact', email: 'b@x.io' })).status, 201); assert.equal((await mk('crm', a.token, 'Bola2', { kind: 'contact', email: 'B@x.io' })).status, 409);
  const deal = (await mk('crm', a.token, 'Big deal', { kind: 'deal', value: 1000, probability: 40 })).json; assert.equal(deal.data.weighted, 400);
  const z = (await mk('crm', a.token, 'Empty', { kind: 'deal', value: 0 })).json; assert.equal((await patch('crm', z.id, a.token, { status: 2 })).status, 409);
  assert.equal((await patch('crm', deal.id, a.token, { status: 2 })).json.data.weighted, 1000);
  const doc = (await mk('dms', a.token, 'Policy', { kind: 'document', name: 'policy.pdf', retainUntil: '2099-01-01' })).json;
  await patch('dms', doc.id, a.token, { status: 1 }); assert.equal((await patch('dms', doc.id, a.token, { status: 2 })).status, 403, 'owner cannot self-approve');
  assert.equal((await patch('dms', doc.id, s.token, { status: 2 })).status, 200); assert.equal((await patch('dms', doc.id, a.token, { title: 'Edited' })).status, 409, 'approved is immutable');
  assert.equal((await call(`/api/v1/dms/records/${doc.id}`, { method: 'DELETE', token: a.token })).status, 409, 'retention');
  const v2 = (await call(`/api/v1/dms/records/${doc.id}/version`, { method: 'POST', token: a.token })).json; assert.equal(v2.data.version, 2); assert.equal(v2.status, 0);
});

test('School, CMS, restaurant, project rules', async () => {
  const a = await reg('edu', 'a@edu.io');
  await mk('sis', a.token, 'Class A', { kind: 'class', name: 'JSS1', capacity: 1 });
  const st = (await mk('sis', a.token, 'Tola', { kind: 'student', studentId: 'S1', class: 'JSS1' })).json; assert.equal((await mk('sis', a.token, 'Kemi', { kind: 'student', studentId: 'S2', class: 'JSS1' })).status, 409, 'class full');
  assert.equal((await patch('sis', st.id, a.token, { status: 2 })).status, 409, 'cannot graduate without results');
  assert.equal((await mk('sis', a.token, 'Maths', { kind: 'result', studentId: 'S1', subject: 'Maths', score: 72 })).json.data.grade, 'A'); assert.equal((await mk('sis', a.token, 'Maths again', { kind: 'result', studentId: 'S1', subject: 'Maths', score: 50 })).status, 409);
  await patch('sis', st.id, a.token, { status: 1 }); const g = await patch('sis', st.id, a.token, { status: 2 }); assert.equal(g.status, 200); assert.equal(g.json.data.average, 72);
  const pg = (await mk('cms', a.token, 'Home', { slug: 'home', body: 'Hi' })).json; assert.equal((await mk('cms', a.token, 'Home2', { slug: 'home' })).status, 409); assert.equal((await patch('cms', pg.id, a.token, { status: 1 })).status, 409, 'needs publishAt');
  const p2 = (await mk('cms', a.token, 'About', { slug: 'about', publishAt: '2099-01-01' })).json; assert.equal((await patch('cms', p2.id, a.token, { status: 1 })).status, 200);
  const o = await mk('rest', a.token, 'Order T1', { table: 'T1', items: [{ name: 'Jollof', qty: 2, price: 3000 }] }); assert.equal(o.json.data.total, 6600); assert.equal((await mk('rest', a.token, 'Order T1b', { table: 'T1', items: [{ name: 'Tea', qty: 1, price: 500 }] })).status, 409);
  await patch('rest', o.json.id, a.token, { status: 1 }); await patch('rest', o.json.id, a.token, { status: 2 }); assert.equal((await mk('rest', a.token, 'Order T1c', { table: 'T1', items: [{ name: 'Tea', qty: 1, price: 500 }] })).status, 201, 'table free after served');
  const t1 = (await mk('pm', a.token, 'Design', {})).json, t2 = (await mk('pm', a.token, 'Build', { dependsOn: t1.id })).json;
  assert.equal((await patch('pm', t2.id, a.token, { status: 1 })).status, 409, 'blocked by dependency'); assert.equal((await call('/api/v1/pm/progress', { token: a.token })).json.blocked, 1);
  await patch('pm', t1.id, a.token, { status: 1 }); await patch('pm', t1.id, a.token, { status: 2 }); assert.equal((await patch('pm', t2.id, a.token, { status: 1 })).status, 200); assert.equal((await call('/api/v1/pm/progress', { token: a.token })).json.percent, 50);
});

test('HR leave + payroll, real estate, fleet, manufacturing, membership rules', async () => {
  const a = await reg('corp', 'a@corp.io');
  await mk('hr', a.token, 'Emp 1', { kind: 'employee', email: 'e1@corp.io', salary: 100000 }, 1); await mk('hr', a.token, 'Emp 2', { kind: 'employee', email: 'e2@corp.io', salary: 200000 }, 1);
  const lv = (f, t) => mk('hr', a.token, 'Leave', { kind: 'leave', employee: 'e1@corp.io', from: f, to: t });
  assert.equal((await lv('2031-03-01', '2031-03-10')).json.data.balanceAfter, 10); assert.equal((await lv('2031-03-05', '2031-03-06')).status, 409, 'overlap'); assert.equal((await lv('2031-04-01', '2031-04-15')).status, 409, 'over balance');
  const pr = await mk('hr', a.token, 'Payroll 2031-03', { kind: 'payroll', month: '2031-03' }); assert.equal(pr.json.data.totals.gross, 300000); assert.equal(pr.json.data.slips[0].net + pr.json.data.slips[0].pension + pr.json.data.slips[0].tax, pr.json.data.slips[0].gross);
  assert.equal((await mk('hr', a.token, 'Payroll again', { kind: 'payroll', month: '2031-03' })).status, 409);
  const prop = (await mk('re', a.token, 'Flat 1', { kind: 'property', address: '1 Main St', rent: 100000 })).json; const L = (s, e) => mk('re', a.token, 'Lease', { kind: 'lease', property: prop.id, tenant: 'Tayo', start: s, end: e });
  const l1 = await L('2031-01-01', '2031-12-31'); assert.equal(l1.json.data.months, 12); assert.equal(l1.json.data.total, 1200000); assert.equal((await L('2031-06-01', '2032-01-31')).status, 409, 'overlapping lease'); assert.equal((await L('2032-01-01', '2032-06-30')).status, 201);
  const rn = await patch('re', l1.json.id, a.token, { status: 2 }); assert.equal(rn.json.data.end, '2032-12-31'); assert.equal(rn.json.data.renewals, 1);
  await mk('fleet', a.token, 'Truck', { kind: 'vehicle', plate: 'LAG-1', odometer: 9000, serviceEvery: 10000 }); const trip = (d, p = 'LAG-1') => mk('fleet', a.token, 'Trip', { kind: 'trip', plate: p, driver: d, distanceKm: 1500 });
  const t1 = (await trip('Dayo')).json, t2 = (await trip('Dayo')).json; assert.equal((await mk('fleet', a.token, 'Bad', { kind: 'trip', plate: 'NOPE', driver: 'X', distanceKm: 1 })).status, 422);
  assert.equal((await patch('fleet', t1.id, a.token, { status: 1 })).status, 200); assert.equal((await patch('fleet', t2.id, a.token, { status: 1 })).status, 409, 'driver busy'); await patch('fleet', t1.id, a.token, { status: 2 });
  assert.ok((await call('/api/v1/notifications', { token: a.token })).json.some(n => /Service due: LAG-1/.test(n.title)));
  await mk('inv', a.token, 'Wood', { sku: 'WOOD', qty: 10, price: 100 }); await mk('mfg', a.token, 'Chair BOM', { kind: 'bom', product: 'CHAIR', components: [{ sku: 'WOOD', qty: 3 }] });
  assert.equal((await mk('mfg', a.token, 'WO none', { kind: 'workorder', product: 'TABLE', qty: 1 })).status, 422); const big = (await mk('mfg', a.token, 'WO big', { kind: 'workorder', product: 'CHAIR', qty: 5 })).json;
  assert.equal((await patch('mfg', big.id, a.token, { status: 1 })).status, 409, 'insufficient components'); const wo = (await mk('mfg', a.token, 'WO', { kind: 'workorder', product: 'CHAIR', qty: 3 })).json;
  assert.equal((await patch('mfg', wo.id, a.token, { status: 1 })).status, 200); await patch('mfg', wo.id, a.token, { status: 2 });
  const inv = (await call('/api/v1/inv/records', { token: a.token })).json.items; assert.equal(inv.find(i => i.data.sku === 'WOOD').data.qty, 1); assert.equal(inv.find(i => i.data.sku === 'CHAIR').data.qty, 3, 'finished goods added');
  const m = (await mk('mem', a.token, 'Ngozi', { kind: 'member', email: 'n@m.io' })).json; assert.equal((await patch('mem', m.id, a.token, { status: 1 })).status, 200); assert.equal((await patch('mem', m.id, a.token, { status: 2 })).status, 409, 'not gold yet');
  const don = (await mk('mem', a.token, 'Gift', { kind: 'donation', member: 'n@m.io', amount: 300000 })).json; assert.equal((await call(`/api/v1/mem/records/${don.id}/pay-cash`, { method: 'POST', token: a.token })).json.paid, true);
  assert.equal((await get('mem', m.id, a.token)).data.tier, 'silver'); assert.equal((await get('mem', m.id, a.token)).data.totalGiven, 300000);
  assert.equal((await call(`/api/v1/mem/records/${don.id}`, { method: 'DELETE', token: a.token })).status, 409, 'paid donations cannot be deleted'); assert.equal((await patch('mem', don.id, a.token, { data: { amount: 1 } })).status, 409);
});
