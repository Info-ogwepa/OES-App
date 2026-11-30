// Authentication: bcrypt password hashes (legacy scrypt hashes are upgraded on login), lockout, token revocation, TOTP MFA with
// AES-256-GCM-encrypted secrets and bcrypt-hashed single-use recovery codes.
import { randomBytes, randomUUID, createCipheriv, createDecipheriv, createHash, scryptSync, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { query, tx, audit } from './db.js';
import { MODULES } from './modules.js';
import { newSecret, verifyCode, uri } from './totp.js';
import { seedRoles, loadRole, canGrant } from './authz.js';
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) throw new Error('JWT_SECRET is required in production');
export const SECRET = process.env.JWT_SECRET || 'dev-only-change-me';
const rounds = () => Number(process.env.BCRYPT_ROUNDS || 12), KEY = () => createHash('sha256').update('oes-enc|' + (process.env.OES_ENC_KEY || SECRET)).digest();
export const hash = (pw) => bcrypt.hash(pw, rounds());
let dummy; const DUMMY = async () => (dummy ||= await hash('dummy-password-for-timing'));
async function check(pw, h) { // returns { ok, upgrade }
  if (!h) return { ok: false }; if (h.startsWith('$2')) return { ok: await bcrypt.compare(pw, h) };
  const [s, k] = h.split(':'); try { const ok = timingSafeEqual(Buffer.from(k, 'hex'), scryptSync(pw, s, 32)); return { ok, upgrade: ok }; } catch { return { ok: false }; } // legacy scrypt
}
export const enc = (t) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', KEY(), iv), d = Buffer.concat([c.update(t, 'utf8'), c.final()]); return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${d.toString('base64')}`; };
export const dec = (t) => { if (!t?.startsWith('v1:')) return t; const [, iv, tag, d] = t.split(':'), c = createDecipheriv('aes-256-gcm', KEY(), Buffer.from(iv, 'base64')); c.setAuthTag(Buffer.from(tag, 'base64')); return Buffer.concat([c.update(Buffer.from(d, 'base64')), c.final()]).toString('utf8'); };
export const sign = (u, mfa = false) => jwt.sign({ sub: u.id, tid: u.tenant_id ?? u.tid, role: u.role, name: u.name, tv: u.token_version ?? 0, mfa }, SECRET, { expiresIn: '12h' });
export const verifyToken = (t) => jwt.verify(t, SECRET);
const fail = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const pw = z.string().min(8).max(72).refine((p) => Buffer.byteLength(p) <= 72, 'Password too long (72 bytes max)');
const creds = z.object({ tenant: z.string().min(2).max(40).regex(/^[a-z0-9-]+$/), email: z.string().email(), password: pw, name: z.string().min(1).max(60).optional() });
const out = (u, mfa = false) => ({ token: sign(u, mfa), user: { id: u.id, name: u.name, role: u.role }, mustChangePassword: !!u.must_change_password });
export async function register(body) {
  const b = creds.parse(body), h = await hash(b.password);
  return tx(async ({ query: q }) => {
    let role = 'customer';
    if (!(await q('select 1 from tenants where id=$1', [b.tenant])).rows.length) { await q('insert into tenants(id,active) values ($1,$2)', [b.tenant, JSON.stringify(MODULES.map(m => m.id))]); await seedRoles(q, b.tenant); role = 'admin'; }
    if ((await q('select 1 from users where tenant_id=$1 and email=$2', [b.tenant, b.email])).rows.length) throw fail(409, 'Email already registered');
    const u = { id: randomUUID(), tenant_id: b.tenant, email: b.email, name: b.name || b.email.split('@')[0], role, token_version: 0 };
    await q('insert into users(id,tenant_id,email,name,role,pw) values ($1,$2,$3,$4,$5,$6)', [u.id, u.tenant_id, u.email, u.name, u.role, h]); await audit(q, b.tenant, { actor: u.id, action: 'register', meta: { role } }); return out(u);
  });
}
export async function login(body) {
  const b = z.object({ tenant: z.string(), email: z.string().email(), password: z.string().max(200), code: z.string().optional() }).parse(body);
  const u = (await query('select * from users where tenant_id=$1 and email=$2', [b.tenant, b.email])).rows[0];
  if (u?.locked_until && new Date(u.locked_until) > new Date()) throw fail(423, 'Account temporarily locked. Try again later.');
  const c = await check(b.password, u?.pw ?? await DUMMY()), bad = async () => { if (u) { const n = u.failed_attempts + 1, lock = n >= 5; await query('update users set failed_attempts=$1, locked_until=$2 where id=$3', [lock ? 0 : n, lock ? new Date(Date.now() + 15 * 6e4) : null, u.id]); await audit(query, u.tenant_id, { actor: u.id, action: lock ? 'login.locked' : 'login.failed' }); } };
  if (!u || !c.ok || !u.active) { await bad(); throw fail(401, 'Invalid credentials'); }
  let mfa = false;
  if (u.mfa_enabled) {
    const code = (b.code || '').trim(); mfa = !!code && verifyCode(dec(u.mfa_secret), code);
    if (!mfa && code.length > 6) for (const r of (await query('select id,hash from mfa_recovery where user_id=$1 and not used', [u.id])).rows) if (await bcrypt.compare(code, r.hash)) { await query('update mfa_recovery set used=true where id=$1', [r.id]); mfa = true; break; }
    if (!mfa) { await bad(); throw fail(401, 'MFA code required', { mfa_required: true }); }
  }
  if (c.upgrade) await query('update users set pw=$1 where id=$2', [await hash(b.password), u.id]); // scrypt -> bcrypt
  await query('update users set failed_attempts=0, locked_until=null where id=$1', [u.id]); await audit(query, u.tenant_id, { actor: u.id, action: 'login' }); return out(u, mfa);
}
export async function addUser(tenant, actorUser, body) {
  const actor = actorUser.sub;
  const b = z.object({ email: z.string().email(), password: pw, name: z.string().min(1).max(60), role: z.string().min(1).max(40) }).parse(body);
  if (!(await query('select 1 from roles where tenant_id=$1 and name=$2', [tenant, b.role])).rows.length && !['admin', 'staff', 'customer'].includes(b.role)) throw fail(400, 'Unknown role'); const target = await loadRole(tenant, b.role); if (!canGrant(actorUser, target.perms)) throw fail(403, 'You cannot assign a role with more permissions than your own');
  const id = randomUUID(); try { await query('insert into users(id,tenant_id,email,name,role,pw) values ($1,$2,$3,$4,$5,$6)', [id, tenant, b.email, b.name, b.role, await hash(b.password)]); } catch { throw fail(409, 'Email already registered'); }
  await audit(query, tenant, { actor, action: 'user.create', target: id, meta: { role: b.role } }); return { id, name: b.name, role: b.role };
}
export async function changePassword(user, current, next) {
  pw.parse(next); const u = (await query('select * from users where id=$1', [user.sub])).rows[0]; if (!(await check(current, u.pw)).ok) throw fail(401, 'Current password is incorrect');
  const r = (await query('update users set pw=$1, must_change_password=false, token_version=token_version+1 where id=$2 returning *', [await hash(next), u.id])).rows[0]; await audit(query, u.tenant_id, { actor: u.id, action: 'password.change' }); return out(r, user.mfa);
}
export async function resetPassword(tenant, actor, id) {
  const temp = randomBytes(9).toString('base64url'), r = await query('update users set pw=$1, must_change_password=true, token_version=token_version+1, failed_attempts=0, locked_until=null where id::text=$2 and tenant_id=$3', [await hash(temp), id, tenant]);
  if (!(r.affectedRows ?? r.rowCount)) throw fail(404, 'User not found'); await audit(query, tenant, { actor, action: 'password.reset', target: id }); return { temporaryPassword: temp };
}
export async function mfaSetup(user) { const s = newSecret(); await query('update users set mfa_secret=$1, mfa_enabled=false where id=$2', [enc(s), user.sub]); const e = (await query('select email from users where id=$1', [user.sub])).rows[0].email; return { secret: s, otpauth: uri(s, e) }; }
export async function mfaEnable(user, code) {
  const u = (await query('select mfa_secret from users where id=$1', [user.sub])).rows[0]; if (!u?.mfa_secret || !verifyCode(dec(u.mfa_secret), code)) throw fail(400, 'Invalid code');
  const codes = Array.from({ length: 8 }, () => randomBytes(5).toString('hex')); await query('delete from mfa_recovery where user_id=$1', [user.sub]);
  for (const c of codes) await query('insert into mfa_recovery(id,user_id,hash) values ($1,$2,$3)', [randomUUID(), user.sub, await hash(c)]);
  await query('update users set mfa_enabled=true where id=$1', [user.sub]); await audit(query, user.tid, { actor: user.sub, action: 'mfa.enable' }); return { enabled: true, recoveryCodes: codes }; // shown once; only hashes are stored
}
