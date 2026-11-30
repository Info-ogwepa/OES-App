// Administration: users, roles & permissions, sessions, password management. All guarded by RBAC permissions (admin:users / admin:roles).
import { Router } from 'express';
import { z } from 'zod';
import { auth, requirePerm } from './middleware.js';
import { query, audit } from './db.js';
import { ALL_PERMS, validPerm, invalidate, loadRole, canGrant } from './authz.js';
import { changePassword, resetPassword, mfaSetup, mfaEnable, addUser } from './auth.js';
import { fail } from './domain.js';
const h = (fn) => (req, res, next) => fn(req, res).catch(next);
export const admin = Router();
admin.get('/auth/me', auth, h(async (q, r) => r.json({ user: { id: q.user.sub, name: q.user.name, role: q.user.role, mustChangePassword: !!q.user.mustChange }, permissions: [...q.user.perms], ownOnly: q.user.ownOnly })));
admin.post('/auth/change-password', auth, h(async (q, r) => r.json(await changePassword(q.user, String(q.body?.current), String(q.body?.next)))));
admin.post('/auth/logout-all', auth, h(async (q, r) => { await query('update users set token_version=token_version+1 where id=$1', [q.user.sub]); await audit(query, q.tenant.id, { actor: q.user.sub, action: 'logout.all' }); r.status(204).end(); }));
admin.post('/auth/mfa/setup', auth, h(async (q, r) => r.json(await mfaSetup(q.user))));
admin.post('/auth/mfa/enable', auth, h(async (q, r) => r.json(await mfaEnable(q.user, String(q.body?.code)))));
admin.get('/admin/permissions', auth, requirePerm('admin:roles', 'admin:users'), (q, r) => r.json({ permissions: ALL_PERMS }));
admin.patch('/admin/organization', auth, requirePerm('admin:users'), h(async (q, r) => {
  const locale = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).refine(value =>
    Intl.NumberFormat.supportedLocalesOf([value]).length > 0);
  const currencies = new Set(Intl.supportedValuesOf('currency'));
  const currency = z.string().regex(/^[A-Z]{3}$/).refine(value => currencies.has(value));
  const timeZone = z.string().min(1).max(64).refine(value => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
  });
  const b = z.object({ name: z.string().min(1).max(80).optional(), logoUrl: z.string().url().max(1000).or(z.literal('')).optional(), accent: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), locale: locale.optional(), currency: currency.optional(), timeZone: timeZone.optional(), callRecording: z.boolean().optional() }).parse(q.body);
  const fields = { name: b.name, logo_url: b.logoUrl || null, accent: b.accent, locale: b.locale, currency: b.currency, time_zone: b.timeZone, call_recording: b.callRecording };
  await query('update tenants set name=coalesce($1,name),logo_url=coalesce($2,logo_url),accent=coalesce($3,accent),locale=coalesce($4,locale),currency=coalesce($5,currency),time_zone=coalesce($6,time_zone) where id=$7', [fields.name ?? null, fields.logo_url ?? null, fields.accent ?? null, fields.locale ?? null, fields.currency ?? null, fields.time_zone ?? null, q.tenant.id]);
  if (b.callRecording !== undefined) await query(b.callRecording
    ? 'update tenants set call_recording=true where id=$1'
    : 'update tenants set call_recording=false where id=$1', [q.tenant.id]);
  const x = (await query('select id,name,logo_url "logoUrl",accent,locale,currency,time_zone "timeZone",call_recording "callRecording" from tenants where id=$1', [q.tenant.id])).rows[0];
  await audit(query, q.tenant.id, { actor: q.user.sub, action: 'organization.update', meta: b }); r.json(x);
}));
admin.get('/admin/users', auth, requirePerm('admin:users'), h(async (q, r) => r.json((await query('select id,email,name,role,active,mfa_enabled "mfa",(locked_until>now()) "locked",created_at "createdAt" from users where tenant_id=$1 order by created_at', [q.tenant.id])).rows)));
admin.post('/admin/users', auth, requirePerm('admin:users'), h(async (q, r) => r.status(201).json(await addUser(q.tenant.id, q.user, q.body))));
const admins = async (tid, exceptId) => Number((await query(`select count(*)::int n from users u join roles r on r.tenant_id=u.tenant_id and r.name=u.role where u.tenant_id=$1 and u.active and r.permissions ? '*' and u.id::text<>$2`, [tid, exceptId])).rows[0].n);
admin.patch('/admin/users/:id', auth, requirePerm('admin:users'), h(async (q, r) => {
  const b = z.object({ role: z.string().optional(), active: z.boolean().optional(), name: z.string().min(1).max(60).optional() }).parse(q.body), u = (await query('select * from users where id::text=$1 and tenant_id=$2', [q.params.id, q.tenant.id])).rows[0]; if (!u) throw fail(404, 'User not found');
  if (b.role) { if (!(await query('select 1 from roles where tenant_id=$1 and name=$2', [q.tenant.id, b.role])).rows.length) throw fail(400, 'Unknown role'); }
  if (b.role && !canGrant(q.user, (await loadRole(q.tenant.id, b.role)).perms)) throw fail(403, 'You cannot assign a role with more permissions than your own');
  const wasAdmin = (await loadRole(q.tenant.id, u.role)).perms.has('*'), willBeAdmin = b.role ? (await loadRole(q.tenant.id, b.role)).perms.has('*') : wasAdmin, stays = (b.active ?? u.active) && willBeAdmin;
  if (wasAdmin && !stays && (await admins(q.tenant.id, u.id)) === 0) throw fail(409, 'At least one active administrator is required');
  const x = (await query('update users set role=coalesce($1,role), active=coalesce($2,active), name=coalesce($3,name), token_version=token_version+(case when $1 is not null or $2 is not null then 1 else 0 end) where id=$4 returning id,email,name,role,active', [b.role ?? null, b.active ?? null, b.name ?? null, u.id])).rows[0];
  await audit(query, q.tenant.id, { actor: q.user.sub, action: 'user.update', target: u.id, meta: b }); r.json(x); }));
admin.post('/admin/users/:id/reset-password', auth, requirePerm('admin:users'), h(async (q, r) => r.json(await resetPassword(q.tenant.id, q.user.sub, q.params.id))));
admin.get('/admin/roles', auth, requirePerm('admin:roles', 'admin:users'), h(async (q, r) => r.json((await query('select name,permissions,own_only "ownOnly",system from roles where tenant_id=$1 order by system desc, name', [q.tenant.id])).rows)));
const role = z.object({ name: z.string().regex(/^[a-z][a-z0-9_-]{1,29}$/), permissions: z.array(z.string()).max(300), ownOnly: z.boolean().default(false) });
const okPerms = (ps) => { const bad = ps.filter(p => !validPerm(p)); if (bad.length) throw fail(400, 'Unknown permission: ' + bad[0]); return [...new Set(ps)]; };
admin.post('/admin/roles', auth, requirePerm('admin:roles'), h(async (q, r) => { const b = role.parse(q.body), perms = okPerms(b.permissions);
  if (!canGrant(q.user, perms)) throw fail(403, 'You cannot grant permissions you do not have');
  try { await query('insert into roles(id,tenant_id,name,permissions,own_only) values (gen_random_uuid(),$1,$2,$3,$4)', [q.tenant.id, b.name, JSON.stringify(perms), b.ownOnly]); } catch { throw fail(409, 'Role already exists'); }
  invalidate(q.tenant.id); await audit(query, q.tenant.id, { actor: q.user.sub, action: 'role.create', target: b.name }); r.status(201).json({ name: b.name, permissions: perms, ownOnly: b.ownOnly }); }));
admin.put('/admin/roles/:name', auth, requirePerm('admin:roles'), h(async (q, r) => { const b = role.omit({ name: true }).parse(q.body), perms = okPerms(b.permissions), cur = (await query('select system from roles where tenant_id=$1 and name=$2', [q.tenant.id, q.params.name])).rows[0];
  if (!cur) throw fail(404, 'Role not found'); if (cur.system) throw fail(409, 'System roles cannot be edited - create a custom role'); if (!canGrant(q.user, perms)) throw fail(403, 'You cannot grant permissions you do not have');
  await query('update roles set permissions=$1, own_only=$2 where tenant_id=$3 and name=$4', [JSON.stringify(perms), b.ownOnly, q.tenant.id, q.params.name]); invalidate(q.tenant.id);
  await audit(query, q.tenant.id, { actor: q.user.sub, action: 'role.update', target: q.params.name }); r.json({ name: q.params.name, permissions: perms, ownOnly: b.ownOnly }); }));
admin.delete('/admin/roles/:name', auth, requirePerm('admin:roles'), h(async (q, r) => { const cur = (await query('select system from roles where tenant_id=$1 and name=$2', [q.tenant.id, q.params.name])).rows[0];
  if (!cur) throw fail(404, 'Role not found'); if (cur.system) throw fail(409, 'System roles cannot be deleted'); if (Number((await query('select count(*)::int n from users where tenant_id=$1 and role=$2', [q.tenant.id, q.params.name])).rows[0].n)) throw fail(409, 'Role is assigned to users');
  await query('delete from roles where tenant_id=$1 and name=$2', [q.tenant.id, q.params.name]); invalidate(q.tenant.id); await audit(query, q.tenant.id, { actor: q.user.sub, action: 'role.delete', target: q.params.name }); r.status(204).end(); }));
