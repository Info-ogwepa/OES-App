import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const KEY = 'replication-key-0123456789', A = 41000 + Math.floor(Math.random() * 400), B = A + 500, kids = [], logs = [];
const start = (port, id, peer) => { const k = spawn(process.execPath, ['src/index.js'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, PORT: String(port), OES_NODE_ID: id, OES_PEERS: `http://localhost:${peer}`, OES_REPLICATION_KEY: KEY, OES_SYNC_SECONDS: '1', JWT_SECRET: 'shared-secret-for-branches', BCRYPT_ROUNDS: '4', AUTH_RATE_LIMIT: '1000', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] }); k.stdout.on('data', d => logs.push(String(d))); k.stderr.on('data', d => logs.push(String(d))); kids.push(k); return k; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const waitUp = async (port) => { for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://localhost:${port}/health`)).ok) return; } catch {} await sleep(200); } throw new Error('node did not start: ' + logs.join('')); };
const call = async (port, p, { method = 'GET', token, body } = {}) => { const r = await fetch(`http://localhost:${port}${p}`, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) }); const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; } return { status: r.status, json }; };
const until = async (fn, ms = 25000) => { const t = Date.now(); let last; while (Date.now() - t < ms) { try { last = await fn(); if (last) return last; } catch {} await sleep(300); } throw new Error('timed out waiting for replication. logs: ' + logs.join('').slice(-800)); };
test.before(async () => { start(A, 'node-a', B); start(B, 'node-b', A); await waitUp(A); await waitUp(B); });
test.after(() => kids.forEach(k => k.kill()));

test('two branch servers replicate users, roles, records, deletes and stock with deterministic conflict resolution', async () => {
  assert.equal((await call(A, '/api/v1/replication/changes')).status, 401, 'peer endpoint needs the shared key');
  const adm = (await call(A, '/api/v1/auth/register', { method: 'POST', body: { tenant: 'chain', email: 'ada@chain.io', password: 'password123', name: 'Ada' } })).json;
  const adminB = await until(async () => { const r = await call(B, '/api/v1/auth/login', { method: 'POST', body: { tenant: 'chain', email: 'ada@chain.io', password: 'password123' } }); return r.status === 200 && r.json; }); assert.ok(adminB.token, 'user + password hash replicated, login works on branch B');
  const rec = (await call(A, '/api/v1/help/records', { method: 'POST', token: adm.token, body: { title: 'Ticket 1', data: { priority: 'low' } } })).json;
  await until(async () => (await call(B, '/api/v1/help/records', { token: adminB.token })).json.items?.some(i => i.id === rec.id));
  assert.equal((await call(B, `/api/v1/help/records/${rec.id}`, { method: 'PATCH', token: adminB.token, body: { status: 1 } })).status, 200);
  await until(async () => (await call(A, `/api/v1/help/records/${rec.id}`, { token: adm.token })).json.status === 1);
  // concurrent edits: the later write wins on both branches
  await call(A, `/api/v1/help/records/${rec.id}`, { method: 'PATCH', token: adm.token, body: { title: 'edit-from-A' } }); await sleep(60); await call(B, `/api/v1/help/records/${rec.id}`, { method: 'PATCH', token: adminB.token, body: { title: 'edit-from-B' } });
  await until(async () => { const a = (await call(A, `/api/v1/help/records/${rec.id}`, { token: adm.token })).json.title, b = (await call(B, `/api/v1/help/records/${rec.id}`, { token: adminB.token })).json.title; return a === 'edit-from-B' && b === 'edit-from-B'; });
  // stock changes made by raw SQL operations replicate too
  await call(A, '/api/v1/inv/records', { method: 'POST', token: adm.token, body: { title: 'Rice', data: { sku: 'RICE', qty: 10, price: 100 } } }); await until(async () => (await call(B, '/api/v1/inv/records', { token: adminB.token })).json.items?.length === 1);
  await call(A, '/api/v1/inv/adjust', { method: 'POST', token: adm.token, body: { sku: 'RICE', delta: -4 } }); await until(async () => (await call(B, '/api/v1/inv/records', { token: adminB.token })).json.items[0].data.qty === 6);
  // custom role created on A is enforced on B
  await call(A, '/api/v1/admin/roles', { method: 'POST', token: adm.token, body: { name: 'viewer', permissions: ['help:read'] } }); await call(A, '/api/v1/admin/users', { method: 'POST', token: adm.token, body: { email: 'v@chain.io', password: 'password123', name: 'Vi', role: 'viewer' } });
  const v = await until(async () => { const r = await call(B, '/api/v1/auth/login', { method: 'POST', body: { tenant: 'chain', email: 'v@chain.io', password: 'password123' } }); return r.status === 200 && r.json; });
  assert.equal((await call(B, '/api/v1/help/records', { token: v.token })).status, 200); assert.equal((await call(B, '/api/v1/inv/records', { token: v.token })).status, 403);
  // deletes propagate and are not resurrected
  assert.equal((await call(A, `/api/v1/help/records/${rec.id}`, { method: 'DELETE', token: adm.token })).status, 204); await until(async () => !(await call(B, '/api/v1/help/records', { token: adminB.token })).json.items.some(i => i.id === rec.id));
  await sleep(2500); assert.equal((await call(A, '/api/v1/help/records', { token: adm.token })).json.items.some(i => i.id === rec.id), false, 'no resurrection');
  const st = (await call(A, '/api/v1/admin/replication', { token: adm.token })).json; assert.equal(st.node, 'node-a'); assert.equal(st.peers[0].last_error, null);
});
