process.env.BCRYPT_ROUNDS = '4'; process.env.AUTH_RATE_LIMIT = '1000';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { init, close } from '../src/db.js';
import { createApp } from '../src/index.js';
let base, server;
const raw = async (p, { method = 'GET', token, body } = {}) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) }); const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = null; } return { status: r.status, json, text: t, headers: r.headers }; };
const call = raw;
const reg = async (tenant, email) => (await raw('/api/v1/auth/register', { method: 'POST', body: { tenant, email, password: 'password123' } })).json;
test.before(async () => { await init(); server = http.createServer(createApp()); await new Promise(r => server.listen(0, r)); base = 'http://localhost:' + server.address().port; });
test.after(async () => { server.closeAllConnections?.(); server.close(); await close(); });

test('production-depth features: pagination, filters, sorting, CSV export, import, comments, history', async () => {
  const a = await reg('depth', 'a@d.io'), c = await reg('depth', 'c@d.io');
  for (let i = 1; i <= 7; i++) await call('/api/v1/help/records', { method: 'POST', token: a.token, body: { title: `Ticket ${i}`, detail: i % 2 ? 'odd' : 'even', status: i === 7 ? 1 : 0, data: { priority: 'low' } } });
  const p1 = (await call('/api/v1/help/records?limit=3&offset=0&sort=title&order=asc', { token: a.token })).json; assert.equal(p1.total, 7); assert.equal(p1.items.length, 3); assert.equal(p1.items[0].title, 'Ticket 1'); assert.equal(p1.limit, 3);
  assert.equal((await call('/api/v1/help/records?limit=3&offset=6&sort=title&order=asc', { token: a.token })).json.items[0].title, 'Ticket 7');
  assert.equal((await call('/api/v1/help/records?status=1', { token: a.token })).json.total, 1); assert.equal((await call('/api/v1/help/records?q=even', { token: a.token })).json.total, 3); assert.equal((await call('/api/v1/help/records?q=%25', { token: a.token })).json.total, 0);
  const csv = await call('/api/v1/help/export.csv?q=odd', { token: a.token }); assert.match(csv.headers.get('content-type'), /text\/csv/); const lines = csv.text.split('\r\n'); assert.equal(lines.length, 5); assert.match(lines[0], /^id,title,detail,status,statusLabel,createdAt,updatedAt,.*data\.priority/);
  await call('/api/v1/help/records', { method: 'POST', token: a.token, body: { title: '=HYPERLINK("http://evil")', data: {} } }); assert.ok((await call('/api/v1/help/export.csv?q=HYPERLINK', { token: a.token })).text.includes(`"'=HYPERLINK`), 'CSV formula injection neutralised');
  assert.equal((await call('/api/v1/pharm/export.csv', { token: c.token })).status, 403, 'no export without read permission'); assert.equal((await call('/api/v1/help/export.csv', { token: c.token })).text.split('\r\n').length, 1, 'customer export is limited to own records');
  const imp = (await call('/api/v1/crm/import', { method: 'POST', token: a.token, body: { rows: [{ title: 'Ok', data: { kind: 'contact', email: 'i@x.io' } }, { title: 'Dup', data: { kind: 'contact', email: 'i@x.io' } }, { title: 'Bad', data: { kind: 'deal' } }] } })).json; assert.deepEqual([imp.imported, imp.failed], [1, 2]);
  const rec = (await call('/api/v1/crm/records', { method: 'POST', token: c.token, body: { title: 'Mine', data: { kind: 'contact', email: 'm@x.io' } } })).json; const other = imp.results[0].id;
  assert.equal((await call(`/api/v1/crm/records/${rec.id}/comments`, { method: 'POST', token: a.token, body: { text: 'Called the customer' } })).status, 201); assert.equal((await call(`/api/v1/crm/records/${rec.id}/comments`, { token: c.token })).json[0].text, 'Called the customer');
  assert.ok((await call('/api/v1/notifications', { token: c.token })).json.some(n => /New comment/.test(n.title))); assert.equal((await call(`/api/v1/crm/records/${other}/comments`, { token: c.token })).status, 404, 'customer cannot see others');
  const hist = (await call(`/api/v1/crm/records/${rec.id}/history`, { token: a.token })).json; assert.equal(hist[0].action, 'create'); assert.equal(hist[0].actor, 'c');
});

test('LiveKit token endpoint, version, and API v1 backward-compatibility contract', async () => {
  const a = await reg('contract', 'a@c.io'); assert.equal((await call('/api/v1/video/token', { token: a.token })).status, 501);
  Object.assign(process.env, { LIVEKIT_URL: 'wss://lk.lan', LIVEKIT_API_KEY: 'devkey', LIVEKIT_API_SECRET: 'devsecret-devsecret-devsecret-12' });
  const v = (await call('/api/v1/video/token?scope=crm', { token: a.token })).json, d = jwt.verify(v.token, process.env.LIVEKIT_API_SECRET); assert.equal(d.iss, 'devkey'); assert.equal(d.video.room, 'contract:crm'); assert.equal(d.video.roomJoin, true);
  assert.equal((await call('/api/v1/video/token?scope=nope', { token: a.token })).status, 403); for (const k of ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET']) delete process.env[k];
  assert.equal((await call('/api/v1/version')).json.api, 'v1');
  // Frozen v1 surface: these routes must keep existing (a removed route returns a non-JSON 404). Add to this list; never remove from it.
  const V1 = [['GET', '/health'], ['POST', '/api/v1/auth/register'], ['POST', '/api/v1/auth/login'], ['GET', '/api/v1/auth/me'], ['POST', '/api/v1/auth/mfa/setup'], ['POST', '/api/v1/auth/mfa/enable'], ['POST', '/api/v1/auth/change-password'], ['POST', '/api/v1/auth/logout-all'],
    ['GET', '/api/v1/auth/oidc/login'], ['GET', '/api/v1/modules'], ['PATCH', '/api/v1/modules/crm'], ['POST', '/api/v1/users'], ['GET', '/api/v1/admin/users'], ['PATCH', '/api/v1/admin/users/x'], ['GET', '/api/v1/admin/roles'], ['POST', '/api/v1/admin/roles'], ['GET', '/api/v1/admin/permissions'],
    ['GET', '/api/v1/audit'], ['GET', '/api/v1/notifications'], ['POST', '/api/v1/notifications/x/read'], ['POST', '/api/v1/ai/ask'], ['GET', '/api/v1/backup'], ['POST', '/api/v1/restore'], ['POST', '/api/v1/sync'], ['GET', '/api/v1/insights'], ['GET', '/api/v1/analytics/overview'], ['GET', '/api/v1/search?q=ab'],
    ['POST', '/api/v1/payments/initialize'], ['POST', '/api/v1/payments/sandbox/confirm'], ['POST', '/api/v1/pos/records/x/pay-cash'], ['GET', '/api/v1/replication/changes'], ['GET', '/api/v1/admin/replication'], ['GET', '/api/v1/video/token'],
    ['GET', '/api/v1/crm/records'], ['POST', '/api/v1/crm/records'], ['GET', '/api/v1/crm/records/x'], ['PATCH', '/api/v1/crm/records/x'], ['DELETE', '/api/v1/crm/records/x'], ['GET', '/api/v1/crm/export.csv'], ['POST', '/api/v1/crm/import'], ['GET', '/api/v1/crm/records/x/comments'], ['GET', '/api/v1/crm/records/x/history'],
    ['GET', '/api/v1/hotel/availability?from=2030-01-01&to=2030-01-02'], ['POST', '/api/v1/inv/adjust'], ['POST', '/api/v1/pharm/dispense'], ['GET', '/api/v1/hosp/fhir/Patient/x'], ['GET', '/api/v1/pm/progress'], ['POST', '/api/v1/dms/records/x/version'], ['GET', '/api/v1/fin/reports/trial-balance'], ['GET', '/api/v1/pos/records/x/receipt'],
    ['GET', '/api/v1/dms/search?q=ab'], ['POST', '/api/v1/dms/records/x/lock'], ['POST', '/api/v1/dms/records/x/unlock'], ['POST', '/api/v1/dms/records/x/approve'], ['POST', '/api/v1/dms/records/x/share'], ['GET', '/api/v1/dms/records/x/versions'], ['GET', '/api/v1/dms/records/x/diff?with=y'], ['GET', '/api/v1/public/share/x'],
    ['GET', '/api/v1/pharm/fefo?drug=a'], ['POST', '/api/v1/lib/records/x/renew'], ['POST', '/api/v1/cms/records/x/restore'], ['POST', '/api/v1/rest/records/x/split'], ['GET', '/api/v1/pm/records/x/burn'], ['GET', '/api/v1/help/suggest?q=abc'], ['POST', '/api/v1/evt/checkin'], ['POST', '/api/v1/re/rent-run'], ['GET', '/api/v1/re/arrears'], ['POST', '/api/v1/mem/pledge-run'], ['POST', '/api/v1/crm/records/x/convert'],
    ['POST', '/api/v1/hosp/records/x/break-glass'], ['GET', '/api/v1/hosp/records/x/timeline'], ['GET', '/api/v1/hosp/census'], ['GET', '/api/v1/hosp/records/x/discharge-summary'], ['POST', '/api/v1/admin/jobs/run'],
    ['POST', '/api/v1/estate/levy-run'], ['POST', '/api/v1/estate/late-fees'], ['GET', '/api/v1/estate/ledger/101'], ['POST', '/api/v1/estate/gate/checkin'], ['POST', '/api/v1/estate/gate/checkout'], ['GET', '/api/v1/estate/gate/onsite'], ['POST', '/api/v1/estate/records/x/rate'], ['GET', '/api/v1/estate/polls/x/results'], ['POST', '/api/v1/estate/utility-run'], ['GET', '/api/v1/estate/finance-summary'],
    ['POST', '/api/v1/dms/records/x/file'], ['GET', '/api/v1/dms/records/x/file'], ['GET', '/api/v1/dms/records/x/files'], ['GET', '/api/v1/public/share/x/file'], ['POST', '/api/v1/hosp/lab/import'], ['GET', '/api/v1/hosp/lab/worklist'], ['GET', '/api/v1/hosp/claims/summary'], ['GET', '/api/v1/hosp/theatre/schedule']];
  const burner = await reg('contract', 'burner@c.io'); const adminTok = (await call('/api/v1/admin/users', { method: 'POST', token: a.token, body: { email: 'b2@c.io', password: 'password123', name: 'B2', role: 'admin' } })).json && (await call('/api/v1/auth/login', { method: 'POST', body: { tenant: 'contract', email: 'b2@c.io', password: 'password123' } })).json.token;
  for (const [m, p] of V1) { const r = await call(p, { method: m, token: adminTok, body: m === 'GET' ? undefined : {} }); assert.ok(r.json !== null || r.status < 300, `${m} ${p} missing from API v1 (status ${r.status})`); assert.notEqual(r.status, 500, `${m} ${p} crashed`); }
  const ms = (await call('/api/v1/modules', { token: a.token })).json[0]; for (const k of ['id', 'page', 'icon', 'name', 'cat', 'desc', 'statuses', 'customer', 'active', 'available']) assert.ok(k in ms, 'module field ' + k);
  const rec = (await call('/api/v1/help/records', { method: 'POST', token: a.token, body: { title: 'T' } })).json; for (const k of ['id', 'title', 'detail', 'status', 'data', 'ownerId', 'createdAt', 'updatedAt']) assert.ok(k in rec, 'record field ' + k);
  const list = (await call('/api/v1/help/records', { token: a.token })).json; for (const k of ['statuses', 'items']) assert.ok(k in list, 'list field ' + k);
  const lg = (await call('/api/v1/auth/login', { method: 'POST', body: { tenant: 'contract', email: 'a@c.io', password: 'password123' } })).json; for (const k of ['token', 'user']) assert.ok(k in lg);
  assert.equal((await call('/api/v1/help/records/00000000-0000-0000-0000-000000000000', { token: a.token })).json.title, 'Not found', 'error shape stable');
});
