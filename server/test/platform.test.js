import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { init, close, query } from '../src/db.js';
import { createApp } from '../src/index.js';
import { backupAll, exportTenant, importTenant } from '../src/backup.js';
process.env.BCRYPT_ROUNDS = '4';
let base, server; const realFetch = globalThis.fetch; let mockApi = null;
globalThis.fetch = (u, o) => (mockApi && String(u).includes('/chat/completions')) ? mockApi(String(u), o) : realFetch(u, o);
const call = async (p, { method = 'GET', token, body } = {}) => { const r = await realFetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) }); const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; } return { status: r.status, json }; };
const reg = async (tenant, email, name) => (await call('/api/v1/auth/register', { method: 'POST', body: { tenant, email, password: 'password123', name } })).json;
const mk = (mod, token, title, data) => call(`/api/v1/${mod}/records`, { method: 'POST', token, body: { title, data } });
test.before(async () => { await init(); server = http.createServer(createApp()); await new Promise(r => server.listen(0, r)); base = 'http://localhost:' + server.address().port; });
test.after(async () => { server.closeAllConnections?.(); server.close(); await close(); });

test('offline sync is idempotent, validates, and detects conflicts', async () => {
  const a = await reg('syn', 'a@s.io'); const id = 'op-' + Math.random().toString(36).slice(2);
  const ops = [{ opId: id + '-1', type: 'create', module: 'help', body: { title: 'Made offline', data: { priority: 'low' } } }, { opId: id + '-2', type: 'create', module: 'hotel', body: { title: 'bad', data: { kind: 'room' } } }, { opId: id + '-3', type: 'create', module: 'nope', body: {} }];
  const r1 = (await call('/api/v1/sync', { method: 'POST', token: a.token, body: { ops } })).json.results; assert.equal(r1[0].ok, true); assert.equal(r1[1].status, 400); assert.equal(r1[2].status, 404);
  const r2 = (await call('/api/v1/sync', { method: 'POST', token: a.token, body: { ops } })).json.results; assert.equal(r2[0].duplicate, true); assert.equal((await call('/api/v1/help/records', { token: a.token })).json.items.length, 1, 'replay did not duplicate');
  const rec = r1[0].record; const stale = new Date(Date.parse(rec.updatedAt) - 60000).toISOString();
  const up = (await call('/api/v1/sync', { method: 'POST', token: a.token, body: { ops: [{ opId: id + '-4', type: 'update', module: 'help', id: rec.id, body: { status: 1 }, baseUpdatedAt: stale }, { opId: id + '-5', type: 'update', module: 'help', id: rec.id, body: { status: 1 }, baseUpdatedAt: rec.updatedAt }] } })).json.results;
  assert.equal(up[0].status, 409, 'conflict when edited elsewhere'); assert.equal(up[1].ok, true);
});

test('backup, restore (additive), cross-tenant protection, scheduled local backups', async () => {
  const a = await reg('bk', 'a@b.io'), o = await reg('other', 'o@o.io'); await mk('crm', a.token, 'Keep me', { kind: 'contact', email: 'k@k.io' });
  const dump = (await call('/api/v1/backup', { token: a.token })).json; assert.equal(dump.format, 'oes-backup-1'); assert.equal(dump.records.length, 1); assert.ok(!JSON.stringify(dump).includes('mfa_secret'));
  assert.equal((await call('/api/v1/backup', { token: (await call('/api/v1/auth/register', { method: 'POST', body: { tenant: 'bk', email: 'c@b.io', password: 'password123' } })).json.token })).status, 403, 'customers cannot export');
  await query(`delete from records where tenant_id='bk'`); assert.equal((await call('/api/v1/crm/records', { token: a.token })).json.items.length, 0);
  assert.equal((await call('/api/v1/restore', { method: 'POST', token: o.token, body: dump })).status, 400, 'cannot restore into another tenant');
  assert.equal((await call('/api/v1/restore', { method: 'POST', token: a.token, body: dump })).status, 200); assert.equal((await call('/api/v1/crm/records', { token: a.token })).json.items[0].title, 'Keep me');
  await call('/api/v1/restore', { method: 'POST', token: a.token, body: dump }); assert.equal((await call('/api/v1/crm/records', { token: a.token })).json.items.length, 1, 'restore is idempotent');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oesbk-')); await backupAll(dir, 1); await backupAll(dir, 1); assert.equal(fs.readdirSync(dir).filter(f => f.startsWith('oes-bk-')).length, 1, 'old backups pruned');
  const fresh = JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir).find(f => f.startsWith('oes-bk-'))), 'utf8')); assert.equal(fresh.records.length, 1);
});

test('insights, analytics overview and global search', async () => {
  const a = await reg('ins', 'a@i.io'), c = (await call('/api/v1/auth/register', { method: 'POST', body: { tenant: 'ins', email: 'c@i.io', password: 'password123' } })).json;
  await mk('inv', a.token, 'Rice', { sku: 'R', qty: 1, reorderAt: 5, price: 100 }); await mk('lib', a.token, 'Book', { kind: 'book', isbn: '1', copies: 1 });
  await mk('fin', a.token, 'INV-9', { kind: 'invoice', client: 'Zed Ltd', lines: [{ desc: 'x', qty: 1, unit: 5000 }] }); await mk('help', a.token, 'Printer jam', { priority: 'low' });
  const ins = (await call('/api/v1/insights', { token: a.token })).json; assert.ok(ins.some(i => i.module === 'inv' && /restocking/.test(i.title))); assert.ok(ins.some(i => i.module === 'fin' && /unpaid/.test(i.title)));
  assert.deepEqual((await call('/api/v1/insights', { token: c.token })).json, []); const ov = (await call('/api/v1/analytics/overview', { token: a.token })).json; assert.equal(ov.modules.find(m => m.id === 'inv').count, 1); assert.ok(ov.activity.length >= 1);
  assert.equal((await call('/api/v1/search?q=zed', { token: a.token })).json[0].module, 'fin'); assert.equal((await call('/api/v1/search?q=zed', { token: c.token })).json.length, 0, 'customers cannot search staff data');
  assert.equal((await call('/api/v1/search?q=%25', { token: a.token })).json.length, 0, 'wildcards escaped');
});

test('local mode: local LLM on the LAN, manual payments, no cloud calls', async () => {
  const a = await reg('lan', 'a@l.io'); Object.assign(process.env, { OES_MODE: 'local', LOCAL_LLM_URL: 'http://llm.lan:11434/v1', ANTHROPIC_API_KEY: 'should-be-ignored' });
  await mk('help', a.token, 'Router offline', { priority: 'urgent' }); let seen;
  mockApi = async (u, o) => { seen = { u, b: JSON.parse(o.body) }; return new Response(JSON.stringify({ choices: [{ message: { content: 'One urgent ticket: the router.' } }] })); };
  const r = (await call('/api/v1/ai/ask', { method: 'POST', token: a.token, body: { scope: 'help', prompt: 'What is most urgent?' } })).json; assert.equal(r.text, 'One urgent ticket: the router.'); assert.match(seen.u, /llm\.lan/); assert.match(seen.b.messages[0].content, /Router offline/);
  mockApi = null; const inv = (await mk('fin', a.token, 'INV', { kind: 'invoice', client: 'X', lines: [{ desc: 'a', qty: 1, unit: 100 }] })).json; const p = (await call('/api/v1/payments/initialize', { method: 'POST', token: a.token, body: { module: 'fin', recordId: inv.id } })).json;
  assert.equal(p.provider, 'manual'); assert.equal((await call(`/api/v1/fin/records/${inv.id}/pay-cash`, { method: 'POST', token: a.token })).json.paid, true); assert.equal((await call('/health')).json.mode, 'local');
  for (const k of ['OES_MODE', 'LOCAL_LLM_URL', 'ANTHROPIC_API_KEY']) delete process.env[k];
});
