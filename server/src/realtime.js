// Socket.IO: chat rooms per tenant+scope (module id or "oes"), presence, typing, WebRTC signalling relay, live notifications. History in Postgres.
import { Server } from 'socket.io';
import { verifyToken } from './auth.js';
import { query } from './db.js';
import { byId } from './modules.js';
import { setEmitter } from './notify.js';
import { loadRole, has } from './authz.js';
export function attachRealtime(httpServer) {
  const io = new Server(httpServer, { cors: { origin: process.env.CORS_ORIGIN || false } });
  setEmitter((tid, uid, n) => io.to(uid ? `${tid}:user:${uid}` : `${tid}:admins`).emit('notification', { id: n.id, title: n.title, body: n.body, createdAt: n.created_at }));
  io.use(async (s, next) => { try { s.user = verifyToken(s.handshake.auth?.token); const t = (await query('select active from tenants where id=$1', [s.user.tid])).rows[0], u = (await query('select role,active,token_version from users where id=$1', [s.user.sub])).rows[0]; if (!t || !u?.active || u.token_version !== (s.user.tv ?? 0)) throw 0; s.active = t.active; s.user.role = u.role; const r = await loadRole(s.user.tid, u.role); s.user.perms = r.perms; next(); } catch { next(new Error('unauthorized')); } });
  io.on('connection', (s) => {
    s.join(`${s.user.tid}:user:${s.user.sub}`); if (has(s.user, 'admin:audit')) s.join(`${s.user.tid}:admins`);
    const room = (sc) => `${s.user.tid}:${sc}`, allowed = (sc) => sc === 'oes' || (byId[sc] && s.active.includes(sc) && has(s.user, sc + ':read'));
    s.on('join', async (scope, ack) => {
      if (!allowed(scope)) return ack?.({ error: 'forbidden' }); s.join(room(scope)); (s.data.scopes ||= []).push(scope);
      io.to(room(scope)).emit('presence', { user: s.user.name, role: s.user.role, state: 'online' });
      const h = (await query('select id,from_name "from",role,text,kind,attachment,mentions,record_ref "recordRef",read_by "readBy",at from chat where tenant_id=$1 and scope=$2 order by id desc limit 50', [s.user.tid, scope])).rows.reverse(); ack?.({ history: h }); });
    s.on('message', async ({ scope, text, kind = 'text', attachment = null, mentions = [], recordRef = null } = {}, ack) => {
      if (!s.rooms.has(room(scope)) || typeof text !== 'string' || !text.trim()) return ack?.({ error: 'invalid' });
      const cleanMentions = Array.isArray(mentions) ? mentions.slice(0, 50).map(String) : [];
      const r = (await query('insert into chat(tenant_id,scope,from_name,role,text,kind,attachment,mentions,record_ref,read_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id,at', [s.user.tid, scope, s.user.name, s.user.role, text.slice(0, 2000), ['text','file','image'].includes(kind) ? kind : 'text', attachment ? JSON.stringify(attachment).slice(0, 10000) : null, JSON.stringify(cleanMentions), recordRef ? JSON.stringify(recordRef) : null, JSON.stringify([{ id: s.user.sub, at: new Date().toISOString() }])])).rows[0];
      io.to(room(scope)).emit('message', { scope, id: r.id, from: s.user.name, role: s.user.role, text: text.slice(0, 2000), kind, attachment, mentions: cleanMentions, recordRef, readBy: [{ id: s.user.sub, at: r.at }], at: r.at }); ack?.({ ok: true }); });
    s.on('chat:read', async ({ scope, messageId } = {}) => {
      if (!s.rooms.has(room(scope)) || !messageId) return;
      const row = (await query('select read_by from chat where tenant_id=$1 and scope=$2 and id=$3', [s.user.tid, scope, messageId])).rows[0];
      if (!row) return;
      const readBy = Array.isArray(row.read_by) ? row.read_by : [];
      if (!readBy.some(x => x.id === s.user.sub)) {
        readBy.push({ id: s.user.sub, at: new Date().toISOString() });
        await query('update chat set read_by=$1 where tenant_id=$2 and scope=$3 and id=$4', [JSON.stringify(readBy), s.user.tid, scope, messageId]);
        io.to(room(scope)).emit('chat:read', { scope, messageId, readBy });
      }
    });
    s.on('typing', ({ scope } = {}) => s.rooms.has(room(scope)) && s.to(room(scope)).emit('typing', { scope, user: s.user.name }));
    s.on('rtc:signal', ({ scope, to, data } = {}) => { if (s.rooms.has(room(scope))) (to ? s.to(to) : s.to(room(scope))).emit('rtc:signal', { from: s.id, user: s.user.name, data }); });
    s.on('disconnect', () => (s.data.scopes || []).forEach(sc => io.to(room(sc)).emit('presence', { user: s.user.name, role: s.user.role, state: 'offline' })));
  });
  return io;
}
