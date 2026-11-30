// Ordered chain (PRD 21.3): request id -> rate limit -> auth -> tenant -> module active -> RBAC -> handler (validation, audit) -> error format
import { randomUUID } from 'node:crypto';
import { verifyToken } from './auth.js';
import { query } from './db.js';
import { byId } from './modules.js';
import { loadRole, has } from './authz.js';
export const requestId = (req, res, next) => { req.rid = randomUUID(); res.setHeader('x-request-id', req.rid); next(); };
export function rateLimit(max = 300, windowMs = 60000) {
  const hits = new Map(); setInterval(() => hits.clear(), windowMs).unref();
  return (req, res, next) => { const k = req.ip, n = (hits.get(k) || 0) + 1; hits.set(k, n); n > max ? res.status(429).json({ title: 'Too many requests', status: 429 }) : next(); };
}
export async function auth(req, res, next) {
  try { const c = verifyToken((req.headers.authorization || '').replace('Bearer ', ''));
    const t = (await query('select id, active from tenants where id=$1', [c.tid])).rows[0], u = (await query('select role,active,token_version,must_change_password from users where id=$1 and tenant_id=$2', [c.sub, c.tid])).rows[0];
    if (!t || !u || !u.active || u.token_version !== (c.tv ?? 0)) throw new Error('revoked');
    const r = await loadRole(c.tid, u.role); req.tenant = t; req.user = { ...c, role: u.role, perms: r.perms, ownOnly: r.ownOnly, mustChange: u.must_change_password }; next();
  } catch { res.status(401).json({ title: 'Unauthorized', status: 401 }); }
}
const deny = (res, extra = {}) => res.status(403).json({ title: 'Forbidden', status: 403, ...extra });
export const requirePerm = (...perms) => (req, res, next) => { if (!perms.some(p => has(req.user, p))) return deny(res);
  if (perms[0].startsWith('admin:') && process.env.ADMIN_MFA === 'required' && !req.user.mfa) return deny(res, { title: 'MFA required for administration', mfa_required: true }); next(); };
export const modPerm = (action) => (req, res, next) => has(req.user, `${req.module.id}:${action}`) ? next() : deny(res);
export function moduleActive(req, res, next) {
  const m = byId[req.params.mod]; if (!m) return res.status(404).json({ title: 'Unknown module', status: 404 });
  if (!req.tenant.active.includes(m.id)) return res.status(403).json({ title: 'Module not activated for this tenant', status: 403 });
  req.module = m; next();
}
export const errors = (err, req, res, next) => { const status = err.status || (err.name === 'ZodError' ? 400 : 500);
  if (status === 500) console.error(req.rid, err);
  res.status(status).json({ title: err.name === 'ZodError' ? 'Validation failed' : status === 500 ? 'Internal error' : err.message, status, detail: err.issues, mfa_required: err.mfa_required, requestId: req.rid }); };
