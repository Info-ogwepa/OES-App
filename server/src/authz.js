// Role-based authorization. Permissions are strings: "<module>:read|create|update|delete", "<module>:*", "*", plus a few admin/special permissions.
// Roles live in the database per tenant (system roles admin/staff/customer + custom roles). Role changes apply on the next request.
import { MODULES, byId } from './modules.js';
import { query } from './db.js';
const ACT = ['read', 'create', 'update', 'delete'];
export const SPECIAL = ['admin:users', 'admin:roles', 'admin:modules', 'admin:audit', 'admin:backup', 'admin:replication', 'hr:payroll', 'hr:employees', 'fin:approve', 'pos:discount', 'pos:refund', 'dms:classified', 'dms:legalhold', 'hosp:override', 'hosp:restricted', 'estate:approve'];
export const ALL_PERMS = [...MODULES.flatMap(m => ACT.map(a => `${m.id}:${a}`)), ...SPECIAL];
export const SYSTEM = {
  admin: { permissions: ['*'], own_only: false },
  staff: { permissions: MODULES.flatMap(m => ['read', 'create', 'update'].map(a => `${m.id}:${a}`)), own_only: false },
  customer: { permissions: MODULES.filter(m => m.customer).flatMap(m => ['read', 'create'].map(a => `${m.id}:${a}`)), own_only: true },
};
export const validPerm = (p) => p === '*' || ALL_PERMS.includes(p) || (/^[a-z]+:\*$/.test(p) && !!byId[p.split(':')[0]]);
export const seedRoles = async (q, tid) => { for (const [n, r] of Object.entries(SYSTEM)) await q('insert into roles(id,tenant_id,name,permissions,own_only,system) values (gen_random_uuid(),$1,$2,$3,$4,true) on conflict (tenant_id,name) do nothing', [tid, n, JSON.stringify(r.permissions), r.own_only]); };
const cache = new Map();
export const invalidate = (tid) => { for (const k of [...cache.keys()]) if (k.startsWith(tid + '|')) cache.delete(k); };
export async function loadRole(tid, name) {
  const k = tid + '|' + name, c = cache.get(k); if (c && c.t > Date.now() - 15000) return c.v;
  let r = (await query('select permissions,own_only from roles where tenant_id=$1 and name=$2', [tid, name])).rows[0];
  if (!r && SYSTEM[name]) { await seedRoles(query, tid); r = (await query('select permissions,own_only from roles where tenant_id=$1 and name=$2', [tid, name])).rows[0]; }
  const v = r ? { perms: new Set(r.permissions), ownOnly: r.own_only } : { perms: new Set(), ownOnly: true }; cache.set(k, { t: Date.now(), v }); return v;
}
export const has = (u, p) => u.perms.has('*') || u.perms.has(p) || u.perms.has(p.split(':')[0] + ':*');
export const canGrant = (actor, perms) => actor.perms.has('*') || [...perms].every(p => p !== '*' && has(actor, p));
export const isAdmin = (u) => u.perms.has('*');
export const canAny = (u, action) => u.perms.has('*') || [...u.perms].some(p => p.endsWith(':' + action) || p.endsWith(':*'));
