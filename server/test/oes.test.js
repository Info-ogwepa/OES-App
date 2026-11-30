import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { createHmac } from 'node:crypto';
import { io as client } from 'socket.io-client';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { init, close, query } from '../src/db.js';
import { createApp } from '../src/index.js';
import { attachRealtime } from '../src/realtime.js';
import { code } from '../src/totp.js';
process.env.BCRYPT_ROUNDS = '4';
let base, server; const realFetch = globalThis.fetch; let mockApi = null;
globalThis.fetch = (u, o) => (mockApi && String(u).startsWith('https://api.')) ? mockApi(String(u), o) : realFetch(u, o);
const call = async (path, { method = 'GET', token, body, raw } = {}) => {
  const r = await realFetch(base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: raw ?? (body && JSON.stringify(body)) });
  const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; } return { status: r.status, json, headers: r.headers };
};
const reg = async (tenant, email, name) => (await call('/api/v1/auth/register', { method: 'POST', body: { tenant, email, password: 'password123', name } })).json;
const mk = (mod, token, body) => call(`/api/v1/${mod}/records`, { method: 'POST', token, body });
test.before(async () => { await init(); server = http.createServer(createApp()); attachRealtime(server); await new Promise(r => server.listen(0, r)); base = 'http://localhost:' + server.address().port; });
test.after(async () => { server.closeAllConnections?.(); server.close(); await close(); });

test('database migrations applied', async () => { assert.equal((await query('select count(*)::int n from schema_migrations')).rows[0].n, fs.readdirSync(new URL('../migrations', import.meta.url)).filter(f => f.endsWith('.sql')).length); });

test('auth, MFA, RBAC, tenant isolation, module activation, audit', async () => {
  const a = await reg('acme', 'ada@acme.io', 'Ada'), c = await reg('acme', 'chi@acme.io', 'Chioma'); assert.equal(a.user.role, 'admin'); assert.equal(c.user.role, 'customer');
  assert.equal((await call('/api/v1/auth/login', { method: 'POST', body: { tenant: 'acme', email: 'ada@acme.io', password: 'nope-nope' } })).status, 401);
  assert.equal((await call('/api/v1/modules')).status, 401);
  assert.equal((await call('/api/v1/modules', { token: a.token })).json.length, 22);
  const s = (await call('/api/v1/auth/mfa/setup', { method: 'POST', token: a.token })).json; assert.match(s.otpauth, /^otpauth:/);
  assert.equal((await call('/api/v1/auth/mfa/enable', { method: 'POST', token: a.token, body: { code: '000000' } })).status, 400);
  assert.equal((await call('/api/v1/auth/mfa/enable', { method: 'POST', token: a.token, body: { code: code(s.secret) } })).json.enabled, true);
  const L = (code) => call('/api/v1/auth/login', { method: 'POST', body: { tenant: 'acme', email: 'ada@acme.io', password: 'password123', code } });
  const noCode = await L(); assert.equal(noCode.status, 401); assert.equal(noCode.json.mfa_required, true);
  assert.equal((await L('111111')).status, 401); assert.equal((await L(code(s.secret))).status, 200);
  const r = (await mk('crm', a.token, { title: 'Lead A', data: { kind: 'contact', email: 'lead@x.io' } })).json; assert.equal((await call('/api/v1/crm/records', { token: c.token })).json.items.length, 0);
  assert.equal((await mk('pos', c.token, { title: 'x', data: { lines: [{ sku: 'a', qty: 1 }] } })).status, 403);
  assert.equal((await call('/api/v1/crm/records/' + r.id, { method: 'DELETE', token: c.token })).status, 403);
  assert.equal((await call('/api/v1/crm/records/' + r.id, { method: 'PATCH', token: a.token, body: { status: 2 } })).status, 200, 'admin may skip steps');
  await call('/api/v1/modules/dms', { method: 'PATCH', token: a.token, body: { active: false } }); assert.equal((await call('/api/v1/dms/records', { token: a.token })).status, 403);
  const o = await reg('globex', 'g@globex.io'); assert.equal((await call('/api/v1/crm/records', { token: o.token })).json.items.length, 0);
  assert.ok((await call('/api/v1/audit', { token: a.token })).json.length > 5);
});

test('hotel availability prevents double booking and prices the stay', async () => {
  const a = await reg('hotel1', 'h@h.io'), c = (await call('/api/v1/auth/register', { method: 'POST', body: { tenant: 'hotel1', email: 'g@h.io', password: 'password123' } })).json;
  assert.equal((await mk('hotel', a.token, { title: 'Room 101', data: { kind: 'room', number: '101', rate: 50000 } })).status, 201);
  assert.equal((await mk('hotel', c.token, { title: 'Room 999', data: { kind: 'room', number: '999', rate: 1 } })).status, 403, 'guests cannot create rooms');
  const bk = (n, i, o, t = c.token) => mk('hotel', t, { title: 'Stay ' + n, data: { kind: 'reservation', room: '101', guest: 'Zara', checkIn: i, checkOut: o } });
  const r1 = await bk(1, '2030-01-10', '2030-01-13'); assert.equal(r1.status, 201); assert.equal(r1.json.data.total, 150000);
  assert.equal((await bk(2, '2030-01-12', '2030-01-14')).status, 409); assert.equal((await bk(3, '2030-01-13', '2030-01-15')).status, 201);
  assert.equal((await bk(4, '2030-01-15', '2030-01-15')).status, 400);
  assert.equal((await call('/api/v1/hotel/availability?from=2030-01-11&to=2030-01-12', { token: c.token })).json.length, 0);
  assert.equal((await call('/api/v1/hotel/availability?from=2030-02-01&to=2030-02-02', { token: c.token })).json.length, 1);
});

test('inventory + POS: stock, tax, low-stock alert, cash and online payment, webhook signature', async () => {
  const a = await reg('shop', 's@s.io'); await mk('inv', a.token, { title: 'Rice', data: { sku: 'RICE', qty: 10, reorderAt: 3, price: 10000 } });
  assert.equal((await mk('inv', a.token, { title: 'Dup', data: { sku: 'RICE', qty: 1 } })).status, 409);
  const sale = await mk('pos', a.token, { title: 'Sale 1', data: { lines: [{ sku: 'RICE', qty: 8 }] } }); assert.equal(sale.json.data.subtotal, 80000); assert.equal(sale.json.data.tax, 6000); assert.equal(sale.json.data.total, 86000);
  assert.equal((await mk('pos', a.token, { title: 'Sale 2', data: { lines: [{ sku: 'RICE', qty: 5 }] } })).status, 409, 'insufficient stock rolls back');
  assert.equal((await call('/api/v1/inv/adjust', { method: 'POST', token: a.token, body: { sku: 'RICE', delta: 0 } })).json.qty, 2);
  assert.ok((await call('/api/v1/notifications', { token: a.token })).json.some(n => /Low stock/.test(n.title)));
  assert.equal((await call(`/api/v1/pos/records/${sale.json.id}`, { method: 'PATCH', token: a.token, body: { status: 1 } })).status, 409, 'must pay first');
  assert.equal((await call(`/api/v1/pos/records/${sale.json.id}/pay-cash`, { method: 'POST', token: a.token })).json.paid, true);
  assert.equal((await call(`/api/v1/pos/records/${sale.json.id}`, { token: a.token })).json.status, 1);
  const inv = await mk('fin', a.token, { title: 'INV-1', data: { kind: 'invoice', client: 'Acme', lines: [{ desc: 'Work', qty: 2, unit: 5000 }] } }); assert.equal(inv.json.data.total, 10000);
  const pay = (await call('/api/v1/payments/initialize', { method: 'POST', token: a.token, body: { module: 'fin', recordId: inv.json.id } })).json; assert.equal(pay.provider, 'sandbox');
  assert.equal((await call('/api/v1/payments/sandbox/confirm', { method: 'POST', token: a.token, body: { reference: pay.reference } })).json.settled, true);
  assert.equal((await call('/api/v1/payments/sandbox/confirm', { method: 'POST', token: a.token, body: { reference: pay.reference } })).json.settled, false, 'idempotent');
  assert.equal((await call(`/api/v1/fin/records/${inv.json.id}`, { token: a.token })).json.status, 2);
  process.env.PAYSTACK_SECRET = 'sk_test_x'; mockApi = async () => new Response(JSON.stringify({ status: true, data: { authorization_url: 'https://paystack.test/pay' } }));
  const inv2 = await mk('fin', a.token, { title: 'INV-2', data: { kind: 'invoice', client: 'B', lines: [{ desc: 'W', qty: 1, unit: 7000 }] } });
  const p2 = (await call('/api/v1/payments/initialize', { method: 'POST', token: a.token, body: { module: 'fin', recordId: inv2.json.id } })).json; assert.equal(p2.provider, 'paystack'); mockApi = null;
  const raw = JSON.stringify({ event: 'charge.success', data: { reference: p2.reference, amount: 7000 } });
  assert.equal((await call('/webhooks/paystack', { method: 'POST', raw, token: null })).status, 401, 'bad signature');
  const sig = createHmac('sha512', 'sk_test_x').update(raw).digest('hex');
  const wh = await realFetch(base + '/webhooks/paystack', { method: 'POST', headers: { 'x-paystack-signature': sig }, body: raw }); assert.equal(wh.status, 200);
  assert.equal((await call(`/api/v1/fin/records/${inv2.json.id}`, { token: a.token })).json.status, 2); delete process.env.PAYSTACK_SECRET;
  assert.equal((await mk('fin', a.token, { title: 'J', data: { kind: 'journal', lines: [{ account: 'cash', debit: 100 }, { account: 'rev', credit: 90 }] } })).status, 400, 'unbalanced journal');
  assert.equal((await mk('fin', a.token, { title: 'J', data: { kind: 'journal', lines: [{ account: 'cash', debit: 100 }, { account: 'rev', credit: 100 }] } })).status, 201);
});

test('library, hospital, pharmacy, events, helpdesk, LMS rules', async () => {
  const a = await reg('ops', 'o@o.io');
  await mk('lib', a.token, { title: 'Book', data: { kind: 'book', isbn: '111', copies: 1 } });
  const loan = await mk('lib', a.token, { title: 'Loan', data: { kind: 'loan', isbn: '111', member: 'M1' } }); assert.equal(loan.json.status, 1); assert.ok(loan.json.data.due);
  assert.equal((await mk('lib', a.token, { title: 'Loan2', data: { kind: 'loan', isbn: '111', member: 'M2' } })).status, 409);
  assert.equal((await call(`/api/v1/lib/records/${loan.json.id}`, { method: 'PATCH', token: a.token, body: { status: 2 } })).json.data.fine, 0);
  assert.equal((await mk('lib', a.token, { title: 'Loan3', data: { kind: 'loan', isbn: '111', member: 'M3' } })).status, 201, 'copy free after return');
  await mk('hosp', a.token, { title: 'Bed 1', data: { kind: 'bed', ward: 'A', number: 'A1' } });
  const p1 = (await mk('hosp', a.token, { title: 'Patient One', data: { kind: 'patient', bed: 'A1', gender: 'female', dob: '1990-05-01' } })).json, p2 = (await mk('hosp', a.token, { title: 'Patient Two', data: { kind: 'patient', bed: 'A1' } })).json;
  const adm = (id) => call(`/api/v1/hosp/records/${id}`, { method: 'PATCH', token: a.token, body: { status: 1 } });
  assert.equal((await adm(p1.id)).status, 200); assert.equal((await adm(p2.id)).status, 409, 'bed occupied');
  assert.equal((await call(`/api/v1/hosp/fhir/Patient/${p1.id}`, { token: a.token })).json.resourceType, 'Patient');
  await call(`/api/v1/hosp/records/${p1.id}`, { method: 'PATCH', token: a.token, body: { status: 2 } }); assert.equal((await adm(p2.id)).status, 200, 'bed freed on discharge');
  const ok = (await mk('pharm', a.token, { title: 'Paracetamol', data: { kind: 'batch', drug: 'PCM', qty: 20, expiry: '2099-01-01' } })).json, old = (await mk('pharm', a.token, { title: 'Old', data: { kind: 'batch', drug: 'X', qty: 5, expiry: '2000-01-01' } })).json;
  assert.equal((await call('/api/v1/pharm/dispense', { method: 'POST', token: a.token, body: { batchId: old.id, qty: 1 } })).status, 409);
  assert.equal((await call('/api/v1/pharm/dispense', { method: 'POST', token: a.token, body: { batchId: ok.id, qty: 15 } })).json.left, 5);
  assert.equal((await call(`/api/v1/pharm/records/${ok.id}`, { token: a.token })).json.status, 1, 'flagged Low');
  const ev = (await mk('evt', a.token, { title: 'Concert', data: { kind: 'event', capacity: 1 } })).json;
  assert.equal((await mk('evt', a.token, { title: 'T1', data: { kind: 'ticket', event: ev.id, holder: 'A' } })).status, 201); assert.equal((await mk('evt', a.token, { title: 'T2', data: { kind: 'ticket', event: ev.id, holder: 'B' } })).status, 409);
  assert.ok((await mk('help', a.token, { title: 'Down', data: { priority: 'urgent' } })).json.data.slaDue);
  await mk('lms', a.token, { title: 'E1', data: { kind: 'enrollment', course: 'C1', student: 'S1' } }); assert.equal((await mk('lms', a.token, { title: 'E2', data: { kind: 'enrollment', course: 'C1', student: 'S1' } })).status, 409);
});

test('AI assistant: rule fallback and Claude tool-calling loop respect permissions', async () => {
  const a = await reg('ai1', 'a@a.io'), c = (await call('/api/v1/auth/register', { method: 'POST', body: { tenant: 'ai1', email: 'c@a.io', password: 'password123' } })).json;
  assert.match((await call('/api/v1/ai/ask', { method: 'POST', token: a.token, body: { scope: 'help', prompt: 'add Printer broken' } })).json.text, /Added/);
  process.env.ANTHROPIC_API_KEY = 'k'; let turn = 0, seen = [];
  mockApi = async (u, o) => { const b = JSON.parse(o.body); seen.push(b); turn++; return new Response(JSON.stringify(turn % 2 ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + turn, name: 'summarise_module', input: { module: turn > 2 ? 'pos' : 'help' } }] } : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] })); };
  const r1 = (await call('/api/v1/ai/ask', { method: 'POST', token: a.token, body: { scope: 'help', prompt: 'how is helpdesk?' } })).json; assert.equal(r1.text, 'Done.'); assert.match(seen[1].messages.at(-1).content[0].content, /"total":1/);
  seen = []; turn = 2; await call('/api/v1/ai/ask', { method: 'POST', token: c.token, body: { scope: 'crm', prompt: 'show pos' } }); assert.match(seen[1].messages.at(-1).content[0].content, /not have access/, 'customer cannot read POS via AI');
  assert.equal(seen[0].model, 'claude-sonnet-5-5'); mockApi = null; delete process.env.ANTHROPIC_API_KEY;
});

test('OIDC single sign-on against a mock identity provider', async () => {
  await reg('sso', 'root@sso.io'); const { publicKey, privateKey } = await generateKeyPair('RS256'); const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }; let nonce;
  const idp = http.createServer(async (q, r) => { const u = new URL(q.url, 'http://x'), j = (o) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); }; const iss = `http://localhost:${idp.address().port}`;
    if (u.pathname.endsWith('openid-configuration')) return j({ issuer: iss, authorization_endpoint: iss + '/authorize', token_endpoint: iss + '/token', jwks_uri: iss + '/jwks' });
    if (u.pathname === '/jwks') return j({ keys: [jwk] });
    if (u.pathname === '/token') return j({ id_token: await new SignJWT({ email: 'sam@sso.io', email_verified: true, name: 'Sam', nonce }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(iss).setAudience('oes').setSubject('1').setExpirationTime('5m').sign(privateKey) });
    r.statusCode = 404; r.end(); });
  await new Promise(r => idp.listen(0, r)); Object.assign(process.env, { OIDC_ISSUER: `http://localhost:${idp.address().port}`, OIDC_CLIENT_ID: 'oes', OIDC_TENANT: 'sso', OIDC_REDIRECT_URI: base + '/api/v1/auth/oidc/callback' });
  const lg = await call('/api/v1/auth/oidc/login'); assert.equal(lg.status, 302); const loc = new URL(lg.headers.get('location')); nonce = loc.searchParams.get('nonce');
  const cb = await call('/api/v1/auth/oidc/callback?code=abc&state=' + encodeURIComponent(loc.searchParams.get('state'))); assert.equal(cb.status, 302);
  const tok = cb.headers.get('location').split('#sso=')[1]; assert.ok(tok); assert.equal((await call('/api/v1/modules', { token: tok })).status, 200);
  assert.equal((await call('/api/v1/auth/oidc/callback?code=abc&state=forged')).status, 400); idp.close();
});

test('hospital patient appointment booking and workspace pages', async () => {
  const a = await reg('hmsui', 'doctor@hmsui.io', 'Dr Ada'), patient = (await call('/api/v1/auth/register', { method: 'POST', body: { tenant: 'hmsui', email: 'patient@hmsui.io', password: 'password123', name: 'Patient One' } })).json;
  assert.equal((await call('/api/v1/hosp/doctors', { token: patient.token })).status, 200);
  const doctors = (await call('/api/v1/hosp/doctors', { token: patient.token })).json;
  assert.ok(doctors.some(d => d.name === 'Dr Ada'));
  const start = '2030-06-10T10:00';
  const booked = await call('/api/v1/hosp/appointments/book', { method: 'POST', token: patient.token, body: { patientName: 'Patient One', doctor: 'Dr Ada', start, minutes: 20, reason: 'Routine consultation' } });
  assert.equal(booked.status, 201);
  assert.equal((await call('/api/v1/hosp/appointments/my', { token: patient.token })).json.length, 1);
  assert.equal((await call('/api/v1/hosp/appointments/book', { method: 'POST', token: patient.token, body: { patientName: 'Patient One', doctor: 'Dr Ada', start, minutes: 20 } })).status, 409);
  assert.equal((await call(`/api/v1/hosp/appointments/${booked.json.id}/cancel`, { method: 'POST', token: patient.token })).json.cancelled, true);
  assert.equal((await call('/api/v1/hosp/queue', { token: a.token })).status, 200);
  assert.equal((await call('/api/v1/hosp/census', { token: a.token })).status, 200);
  const department = await call('/api/v1/hosp/records', { method: 'POST', token: a.token, body: { title: 'Emergency Department', data: { kind: 'department', code: 'EM', name: 'Emergency', head: 'Dr Ada', location: 'Ground Floor', active: true, capacity: 20 } } });
  assert.equal(department.status, 201);
  const staff = await call('/api/v1/hosp/records', { method: 'POST', token: a.token, body: { title: 'Dr Ben', data: { kind: 'staff', name: 'Dr Ben', department: 'Emergency', role: 'Doctor', specialty: 'Emergency medicine', active: true } } });
  assert.equal(staff.status, 201);
  assert.equal((await call('/api/v1/hosp/records', { method: 'POST', token: a.token, body: { title: 'ICU', data: { kind: 'department', code: 'ICU', name: 'ICU', active: true, capacity: 10 } } })).status, 201);
  const patientRecord = await call('/api/v1/hosp/records', { method: 'POST', token: a.token, body: { title: 'Referral Patient', data: { kind: 'patient', gender: 'unknown', allergies: [] } } });
  assert.equal(patientRecord.status, 201);
  const referral = await call('/api/v1/hosp/records', { method: 'POST', token: a.token, body: { title: 'Emergency to ICU referral', data: { kind: 'referral', patient: patientRecord.json.id, fromDepartment: 'Emergency', toDepartment: 'ICU', reason: 'Needs critical care', priority: 'emergency' } } });
  assert.equal(referral.status, 201);
});

test('live chat, presence, video signalling and live notifications', async () => {
  const a = await reg('chat1', 'a@c.io', 'Ada'), c = (await call('/api/v1/auth/register', { method: 'POST', body: { tenant: 'chat1', email: 'c@c.io', password: 'password123', name: 'Chi' } })).json;
  const s1 = client(base, { auth: { token: a.token } }), s2 = client(base, { auth: { token: c.token } }); const join = (s, sc) => new Promise(r => s.emit('join', sc, r));
  const note = new Promise(r => s1.on('notification', r));
  assert.ok((await join(s1, 'crm')).history); assert.ok((await join(s2, 'crm')).history); assert.equal((await join(s2, 'dms')).error, 'forbidden');
  const got = new Promise(r => s2.on('message', r)); s1.emit('message', { scope: 'crm', text: 'Hello Chi', recordRef: { module: 'crm', id: 'record-1', title: 'Lead A' }, mentions: ['Chi'] }); const message = await got; assert.equal(message.text, 'Hello Chi'); assert.equal(message.recordRef.title, 'Lead A');
  s2.emit('chat:read', { scope: 'crm', messageId: message.id });
  const hist = (await join(s2, 'crm')).history; assert.equal(hist.at(-1).text, 'Hello Chi', 'history persisted in Postgres');
  const sig = new Promise(r => s2.on('rtc:signal', r)); s1.emit('rtc:signal', { scope: 'crm', data: { sdp: 'offer' } }); assert.equal((await sig).data.sdp, 'offer');
  await mk('inv', a.token, { title: 'Pen', data: { sku: 'PEN', qty: 1, reorderAt: 5, price: 100 } }); await mk('pos', a.token, { title: 'S', data: { lines: [{ sku: 'PEN', qty: 1 }] } });
  assert.match((await note).title, /Low stock/); s1.close(); s2.close();
});

test('organization branding and browser push subscriptions', async () => {
  const a = await reg('brand1', 'brand@brand.io');
  const org = (await call('/api/v1/admin/organization', { method: 'PATCH', token: a.token, body: { name: 'Acme OES', accent: '#123456', locale: 'en-GB', currency: 'GBP', timeZone: 'Europe/London', callRecording: true } })).json;
  assert.equal(org.name, 'Acme OES'); assert.equal(org.accent, '#123456');
  assert.equal(org.timeZone, 'Europe/London');
  const visible = (await call('/api/v1/organization', { token: a.token })).json;
  assert.equal(visible.name, 'Acme OES');
  assert.equal(visible.timeZone, 'Europe/London');
  assert.equal((await call('/api/v1/admin/organization', { method: 'PATCH', token: a.token, body: { timeZone: 'Not/A_Timezone' } })).status, 400);
  assert.equal((await call('/api/v1/admin/organization', { method: 'PATCH', token: a.token, body: { locale: 'zz-ZZ' } })).status, 400);
  assert.equal((await call('/api/v1/admin/organization', { method: 'PATCH', token: a.token, body: { currency: 'XYZ' } })).status, 400);
  assert.equal((await call('/api/v1/push/subscribe', { method: 'POST', token: a.token, body: { endpoint: 'https://push.example/subscription', keys: { p256dh: 'key', auth: 'auth' } } })).status, 201);
  assert.equal((await call('/api/v1/push/unsubscribe', { method: 'POST', token: a.token, body: { endpoint: 'https://push.example/subscription' } })).status, 204);
});
