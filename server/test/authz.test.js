process.env.AUTH_RATE_LIMIT = '1000';
process.env.BCRYPT_ROUNDS = '4';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { scryptSync, randomBytes } from 'node:crypto';
import { init, close, query } from '../src/db.js';
import { createApp } from '../src/index.js';
import { code } from '../src/totp.js';
let base, server;
const call = async (p, { method = 'GET', token, body } = {}) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) }); const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; } return { status: r.status, json }; };
const reg = async (tenant, email, name) => (await call('/api/v1/auth/register', { method: 'POST', body: { tenant, email, password: 'password123', name } })).json;
const login = (tenant, email, password = 'password123', code) => call('/api/v1/auth/login', { method: 'POST', body: { tenant, email, password, code } });
test.before(async () => { await init(); server = http.createServer(createApp()); await new Promise(r => server.listen(0, r)); base = 'http://localhost:' + server.address().port; });
test.after(async () => { server.closeAllConnections?.(); server.close(); await close(); });

test('passwords are bcrypt hashed; legacy scrypt hashes upgrade on login; MFA secrets are encrypted; recovery codes hashed', async () => {
  const a = await reg('sec', 'a@sec.io', 'Ada'); let u = (await query(`select pw from users where email='a@sec.io'`)).rows[0]; assert.match(u.pw, /^\$2[aby]\$04\$/);
  assert.equal((await call('/api/v1/auth/register', { method: 'POST', body: { tenant: 'sec', email: 'long@sec.io', password: 'x'.repeat(73) } })).status, 400, '72-byte bcrypt limit enforced');
  const salt = randomBytes(16).toString('hex'); await query(`insert into users(id,tenant_id,email,name,role,pw) values (gen_random_uuid(),'sec','old@sec.io','Old','customer',$1)`, [`${salt}:${scryptSync('oldpassword1', salt, 32).toString('hex')}`]);
  assert.equal((await login('sec', 'old@sec.io', 'oldpassword1')).status, 200); assert.match((await query(`select pw from users where email='old@sec.io'`)).rows[0].pw, /^\$2/, 'upgraded to bcrypt');
  const s = (await call('/api/v1/auth/mfa/setup', { method: 'POST', token: a.token })).json; assert.match((await query(`select mfa_secret from users where email='a@sec.io'`)).rows[0].mfa_secret, /^v1:/, 'secret encrypted at rest');
  const en = (await call('/api/v1/auth/mfa/enable', { method: 'POST', token: a.token, body: { code: code(s.secret) } })).json; assert.equal(en.recoveryCodes.length, 8);
  assert.ok((await query(`select hash from mfa_recovery`)).rows.every(r => /^\$2/.test(r.hash)) && !JSON.stringify((await query(`select hash from mfa_recovery`)).rows).includes(en.recoveryCodes[0]));
  assert.equal((await login('sec', 'a@sec.io')).status, 401); assert.equal((await login('sec', 'a@sec.io', 'password123', code(s.secret))).status, 200);
  assert.equal((await login('sec', 'a@sec.io', 'password123', en.recoveryCodes[0])).status, 200); assert.equal((await login('sec', 'a@sec.io', 'password123', en.recoveryCodes[0])).status, 401, 'recovery code is single use');
});

test('account lockout, password change/reset, token revocation', async () => {
  const a = await reg('acct', 'a@acct.io'), c = (await reg('acct', 'c@acct.io'));
  for (let i = 0; i < 5; i++) assert.equal((await login('acct', 'c@acct.io', 'wrong-password')).status, 401);
  assert.equal((await login('acct', 'c@acct.io')).status, 423, 'locked even with the right password');
  assert.equal((await call('/api/v1/auth/me', { token: c.token })).status, 200);
  const users = (await call('/api/v1/admin/users', { token: a.token })).json, cu = users.find(u => u.email === 'c@acct.io'); assert.equal(cu.locked, true);
  const tmp = (await call(`/api/v1/admin/users/${cu.id}/reset-password`, { method: 'POST', token: a.token })).json.temporaryPassword; assert.ok(tmp.length >= 10);
  assert.equal((await call('/api/v1/auth/me', { token: c.token })).status, 401, 'old sessions revoked by reset');
  const l = (await login('acct', 'c@acct.io', tmp)).json; assert.equal(l.mustChangePassword, true);
  const ch = await call('/api/v1/auth/change-password', { method: 'POST', token: l.token, body: { current: tmp, next: 'brand-new-pass1' } }); assert.equal(ch.status, 200); assert.equal((await call('/api/v1/auth/me', { token: l.token })).status, 401);
  assert.equal((await login('acct', 'c@acct.io', 'brand-new-pass1')).status, 200); const t2 = (await login('acct', 'a@acct.io')).json.token;
  await call('/api/v1/auth/logout-all', { method: 'POST', token: t2 }); assert.equal((await call('/api/v1/auth/me', { token: t2 })).status, 401);
});

test('custom roles: permission matrix, immediate effect, escalation guards, last-admin guard', async () => {
  const a = await reg('rbac', 'a@rbac.io', 'Ada');
  assert.equal((await call('/api/v1/admin/roles', { method: 'POST', token: a.token, body: { name: 'bad', permissions: ['nope:read'] } })).status, 400);
  const mkRole = (name, permissions, ownOnly = false) => call('/api/v1/admin/roles', { method: 'POST', token: a.token, body: { name, permissions, ownOnly } });
  assert.equal((await mkRole('receptionist', ['hotel:read', 'hotel:create', 'hotel:update'])).status, 201); assert.equal((await mkRole('hr-lead', ['hr:read', 'hr:create', 'hr:employees', 'admin:users'])).status, 201);
  const mkUser = (email, role) => call('/api/v1/admin/users', { method: 'POST', token: a.token, body: { email, password: 'password123', name: email, role } });
  const rid = (await mkUser('r@rbac.io', 'receptionist')).json.id; await mkUser('h@rbac.io', 'hr-lead'); const r = (await login('rbac', 'r@rbac.io')).json, hr = (await login('rbac', 'h@rbac.io')).json;
  assert.ok((await call('/api/v1/auth/me', { token: r.token })).json.permissions.includes('hotel:update'));
  assert.equal((await call('/api/v1/hotel/records', { method: 'POST', token: r.token, body: { title: 'Room 1', data: { kind: 'room', number: '1', rate: 100 } } })).status, 201);
  assert.equal((await call('/api/v1/pharm/records', { token: r.token })).status, 403, 'no pharmacy access'); assert.equal((await call('/api/v1/hotel/records/x', { method: 'DELETE', token: r.token })).status, 403, 'no delete');
  assert.equal((await call('/api/v1/modules', { token: r.token })).json.filter(m => m.available).length, 1); assert.equal((await call('/api/v1/audit', { token: r.token })).status, 403); assert.equal((await call('/api/v1/backup', { token: r.token })).status, 403);
  assert.equal((await call('/api/v1/hr/records', { method: 'POST', token: hr.token, body: { title: 'E', data: { kind: 'payroll', month: '2031-01' } } })).status, 403, 'payroll needs hr:payroll');
  assert.equal((await call('/api/v1/hr/records', { method: 'POST', token: hr.token, body: { title: 'E', data: { kind: 'employee', email: 'e@x.io', salary: 100 } } })).status, 201);
  assert.equal((await call('/api/v1/admin/users', { method: 'POST', token: hr.token, body: { email: 'z@rbac.io', password: 'password123', name: 'Z', role: 'admin' } })).status, 403, 'cannot escalate to admin');
  assert.equal((await call('/api/v1/admin/roles', { method: 'POST', token: hr.token, body: { name: 'x', permissions: ['*'] } })).status, 403);
  await call('/api/v1/admin/roles/receptionist', { method: 'PUT', token: a.token, body: { permissions: ['hotel:read'], ownOnly: false } }); await new Promise(r => setTimeout(r, 16000 * 0)); // cache is invalidated on change
  assert.equal((await call('/api/v1/hotel/records', { method: 'POST', token: r.token, body: { title: 'Room 2', data: { kind: 'room', number: '2', rate: 1 } } })).status, 403, 'role edit applies immediately');
  assert.equal((await call('/api/v1/admin/roles/receptionist', { method: 'DELETE', token: a.token })).status, 409, 'role in use'); assert.equal((await call('/api/v1/admin/roles/staff', { method: 'PUT', token: a.token, body: { permissions: [] } })).status, 409, 'system role locked');
  await call(`/api/v1/admin/users/${rid}`, { method: 'PATCH', token: a.token, body: { active: false } }); assert.equal((await call('/api/v1/auth/me', { token: r.token })).status, 401, 'disabled user is signed out'); assert.equal((await login('rbac', 'r@rbac.io')).status, 401);
  const me = (await call('/api/v1/auth/me', { token: a.token })).json.user.id; assert.equal((await call(`/api/v1/admin/users/${me}`, { method: 'PATCH', token: a.token, body: { role: 'staff' } })).status, 409, 'last admin protected');
});

test('admin MFA enforcement flag', async () => {
  const a = await reg('mfa2', 'a@m.io'); process.env.ADMIN_MFA = 'required'; assert.equal((await call('/api/v1/admin/users', { token: a.token })).status, 403);
  const s = (await call('/api/v1/auth/mfa/setup', { method: 'POST', token: a.token })).json; await call('/api/v1/auth/mfa/enable', { method: 'POST', token: a.token, body: { code: code(s.secret) } });
  const t = (await login('mfa2', 'a@m.io', 'password123', code(s.secret))).json.token; assert.equal((await call('/api/v1/admin/users', { token: t })).status, 200); delete process.env.ADMIN_MFA;
});
