import express from 'express';
import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import jwt from 'jsonwebtoken';
import { byId } from './modules.js';
import { MODULES } from './modules.js';
import { register, login, addUser } from './auth.js';
import { requestId, rateLimit, auth, requirePerm, errors } from './middleware.js';
import { has } from './authz.js';
import { admin } from './admin.js';
import { replication, startReplication } from './replication.js';
import { ops2, publicRoutes } from './ops2.js';
import { files, publicFiles } from './files.js';
import { startJobs } from './jobs.js';
import { resources } from './resources.js';
import { payments, paystackWebhook } from './payments.js';
import { oidc } from './oidc.js';
import { answer } from './ai.js';
import { sync } from './sync.js';
import { insights } from './insights.js';
import { exportTenant, importTenant, startBackups } from './backup.js';
import { attachRealtime } from './realtime.js';
import { init, query, tx, audit } from './db.js';
import { getModuleCustomization, getModuleCustomizations, parseCustomization } from './module-customization.js';
const h = (fn) => (req, res, next) => fn(req, res).catch(next);
export function createApp() {
  const app = express(); app.disable('x-powered-by'); app.set('trust proxy', process.env.TRUST_PROXY ? 1 : false);
  app.use(requestId, rateLimit());
  app.use((q, r, n) => { r.setHeader('x-content-type-options', 'nosniff'); r.setHeader('referrer-policy', 'no-referrer'); r.setHeader('x-frame-options', 'DENY'); r.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
    r.setHeader('content-security-policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; media-src 'self' blob:; frame-ancestors 'none'"); n(); });
  app.post('/webhooks/paystack', express.raw({ type: '*/*', limit: '256kb' }), h(paystackWebhook));
  const json1 = express.json({ limit: '1mb' }); app.use((q, r, n) => (q.path === '/api/v1/restore' ? n() : json1(q, r, n)));
  app.get('/health', h(async (q, r) => { await query('select 1'); r.json({ ok: true, mode: process.env.OES_MODE || 'standard' }); }));
  const api = express.Router(), authLimit = rateLimit(Number(process.env.AUTH_RATE_LIMIT || 20));
  api.post('/auth/register', authLimit, h(async (q, r) => r.status(201).json(await register(q.body))));
  api.post('/auth/login', authLimit, h(async (q, r) => r.json(await login(q.body))));
  api.use(oidc);
  api.get('/modules', auth, h(async (q, r) => {
    const customizations = await getModuleCustomizations(q.tenant.id);
    r.json(MODULES.map(m => ({ ...m, statuses: customizations[m.id].statusLabels, customization: customizations[m.id],
      active: q.tenant.active.includes(m.id), available: has(q.user, m.id + ':read') })));
  }));
  api.put('/modules/:id/customization', auth, requirePerm('admin:modules'), h(async (q, r) => {
    const config = parseCustomization(q.params.id, q.body);
    await tx(async ({ query: dbQuery }) => {
      await dbQuery(`insert into module_customizations(tenant_id,module_id,config,updated_by)
        values ($1,$2,$3,$4) on conflict (tenant_id,module_id)
        do update set config=excluded.config,updated_at=now(),updated_by=excluded.updated_by`,
      [q.tenant.id, q.params.id, JSON.stringify(config), q.user.sub]);
      await audit(dbQuery, q.tenant.id, { actor: q.user.sub, action: 'module.customization.update', module: q.params.id,
        meta: { customFieldCount: config.customFields.length, statusLabels: config.statusLabels, dashboard: config.dashboard } });
    });
    r.json(config);
  }));
  api.get('/modules/:id/dashboard', auth, h(async (q, r) => {
    const mod = byId[q.params.id];
    if (!mod) return r.status(404).json({ title: 'Unknown module', status: 404 });
    if (!q.tenant.active.includes(mod.id) || !has(q.user, mod.id + ':read')) return r.status(403).json({ title: 'Forbidden', status: 403 });
    const customization = await getModuleCustomization(q.tenant.id, mod.id);
    const params = [q.tenant.id, mod.id];
    let scope = '';
    if (q.user.ownOnly) { params.push(q.user.sub); scope = ' and owner_id=$3'; }
    const counts = (await query(`select status,count(*)::int n from records where tenant_id=$1 and module=$2${scope} group by status order by status`, params)).rows;
    const kinds = (await query(`select coalesce(data->>'kind','record') kind,count(*)::int n from records where tenant_id=$1 and module=$2${scope} group by 1 order by n desc limit 20`, params)).rows;
    const recent = (await query(`select id,title,status,data,updated_at "updatedAt" from records where tenant_id=$1 and module=$2${scope} order by updated_at desc limit 6`, params)).rows;
    r.json({
      statuses: customization.statusLabels.map((label, status) => ({ label, status, count: Number(counts.find(x => Number(x.status) === status)?.n || 0) })),
      kinds: kinds.map(x => ({ kind: x.kind, count: Number(x.n) })),
      recent: recent.map(x => ({ id: x.id, title: x.title, status: x.status, kind: x.data.kind || 'record', updatedAt: x.updatedAt })),
      customization
    });
  }));
  api.get('/organization', auth, h(async (q, r) => {
    const x = (await query('select id,name,logo_url "logoUrl",accent,locale,currency,time_zone "timeZone",call_recording "callRecording" from tenants where id=$1', [q.tenant.id])).rows[0];
    r.json({ id: x.id, name: x.name || 'Ogwepa Enterprise Solution', logoUrl: x.logo_url || null, accent: x.accent || '#245c47', locale: x.locale || 'en', currency: x.currency || 'NGN', timeZone: x.timeZone || 'UTC', callRecording: x.call_recording === true || x.call_recording === 'true' || x.call_recording === 1 });
  }));
  api.patch('/modules/:id', auth, requirePerm('admin:modules'), h(async (q, r) => {
    const { active } = z.object({ active: z.boolean() }).parse(q.body); if (!MODULES.some(m => m.id === q.params.id)) return r.status(404).json({ title: 'Unknown module', status: 404 });
    const next = active ? [...new Set([...q.tenant.active, q.params.id])] : q.tenant.active.filter(x => x !== q.params.id);
    await query('update tenants set active=$1 where id=$2', [JSON.stringify(next), q.tenant.id]); await audit(query, q.tenant.id, { actor: q.user.sub, action: 'module.toggle', module: q.params.id, meta: { active } }); r.json({ active: next }); }));
  api.post('/users', auth, requirePerm('admin:users'), h(async (q, r) => r.status(201).json(await addUser(q.tenant.id, q.user, q.body))));
  api.get('/audit', auth, requirePerm('admin:audit'), h(async (q, r) => r.json((await query('select at,actor,action,module,target,meta from audit where tenant_id=$1 order by id desc limit 200', [q.tenant.id])).rows)));
  api.get('/notifications', auth, h(async (q, r) => r.json((await query('select id,title,body,read,created_at "createdAt" from notifications where tenant_id=$1 and (user_id=$2 or (user_id is null and $3)) order by created_at desc limit 50', [q.tenant.id, q.user.sub, has(q.user, 'admin:audit')])).rows)));
  api.post('/notifications/:id/read', auth, h(async (q, r) => { await query('update notifications set read=true where id::text=$1 and tenant_id=$2 and user_id=$3', [q.params.id, q.tenant.id, q.user.sub]); r.status(204).end(); }));
  api.post('/ai/ask', auth, rateLimit(60), h(async (q, r) => { const b = z.object({ scope: z.string().default('oes'), prompt: z.string().min(1).max(1000) }).parse(q.body); r.json(await answer({ tenant: q.tenant, user: q.user, ...b })); }));
  api.get('/push/vapid-key', auth, (q, r) => r.json({ publicKey: process.env.VAPID_PUBLIC_KEY || null }));
  api.post('/push/subscribe', auth, h(async (q, r) => {
    const b = z.object({ endpoint: z.string().url().max(2000), keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }) }).parse(q.body);
    await query('insert into push_subscriptions(id,tenant_id,user_id,endpoint,p256dh,auth) values (gen_random_uuid(),$1,$2,$3,$4,$5) on conflict(tenant_id,user_id,endpoint) do update set p256dh=excluded.p256dh,auth=excluded.auth', [q.tenant.id, q.user.sub, b.endpoint, b.keys.p256dh, b.keys.auth]);
    r.status(201).json({ subscribed: true });
  }));
  api.post('/push/unsubscribe', auth, h(async (q, r) => {
    const b = z.object({ endpoint: z.string().url().max(2000) }).parse(q.body);
    await query('delete from push_subscriptions where tenant_id=$1 and user_id=$2 and endpoint=$3', [q.tenant.id, q.user.sub, b.endpoint]);
    r.status(204).end();
  }));
  api.get('/backup', auth, requirePerm('admin:backup'), h(async (q, r) => { r.setHeader('content-disposition', `attachment; filename="oes-${q.tenant.id}-${new Date().toISOString().slice(0, 10)}.json"`); r.json(await exportTenant(q.tenant.id, { users: q.query.users !== 'none' })); }));
  api.post('/restore', auth, requirePerm('admin:backup'), express.json({ limit: '200mb' }), h(async (q, r) => { if (q.body?.tenant?.id !== q.tenant.id) return r.status(400).json({ title: 'Backup belongs to a different organisation', status: 400 }); r.json({ restored: await importTenant(q.body) }); }));
  api.get('/version', (q, r) => r.json({ api: 'v1', server: '0.4.0', features: ['rbac', 'sync', 'replication', 'pagination', 'csv-export', 'import', 'comments', 'history'] }));
  api.get('/video/token', auth, h(async (q, r) => {
    const { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = process.env; if (!url || !key || !secret) return r.status(501).json({ title: 'LiveKit is not configured', status: 501 });
    const scope = String(q.query.scope || 'oes'); if (scope !== 'oes' && !(byId[scope] && q.tenant.active.includes(scope) && has(q.user, scope + ':read'))) return r.status(403).json({ title: 'Forbidden', status: 403 });
    const room = `${q.tenant.id}:${scope}`, token = jwt.sign({ name: q.user.name, video: { roomJoin: true, room, canPublish: true, canSubscribe: true } }, secret, { algorithm: 'HS256', issuer: key, subject: q.user.sub, expiresIn: '1h', notBefore: 0 });
    r.json({ url, token, room }); }));
  api.use(replication); api.use(publicRoutes); api.use(publicFiles); api.use(files); api.use(admin); api.use(ops2); api.use(sync, insights); api.use(payments); api.use(resources);
  app.use('/api/v1', api);
  const webPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../web');
  const builtWebPath = path.join(webPath, 'dist');
  app.use(express.static(existsSync(builtWebPath) ? builtWebPath : webPath));
  app.use(errors); return app;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await init(); const server = http.createServer(createApp()); attachRealtime(server);
  const port = Number(process.env.PORT || 3000); server.listen(port, process.env.HOST || '0.0.0.0', () => console.log(`OES (${process.env.OES_MODE || 'standard'} mode) on :${port}`));
  startBackups(); startJobs(); startReplication().catch(e => console.error('replication failed to start', e.message));
  if (process.env.OES_MDNS) try { const { Bonjour } = await import('bonjour-service'); new Bonjour().publish({ name: 'OES', type: 'http', port, host: 'oes.local' }); console.log('advertising oes.local on the LAN'); } catch (e) { console.warn('mDNS unavailable:', e.message); }
}
