process.env.BCRYPT_ROUNDS = '4'; process.env.AUTH_RATE_LIMIT = '10000';
import http from 'node:http';
import { init, close } from '../src/db.js';
import { createApp } from '../src/index.js';
export async function boot() {
  await init(); const server = http.createServer(createApp()); await new Promise(r => server.listen(0, r)); const base = 'http://localhost:' + server.address().port;
  const call = async (p, { method = 'GET', token, body } = {}) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) }); const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; } return { status: r.status, json }; };
  const reg = async (tenant, email = 'admin@x.io') => (await call('/api/v1/auth/register', { method: 'POST', body: { tenant, email, password: 'password123', name: email.split('@')[0] } })).json;
  const staffOf = async (tenant, adminToken, email = 'staff@x.io', role = 'staff') => { await call('/api/v1/users', { method: 'POST', token: adminToken, body: { email, password: 'password123', name: email.split('@')[0], role } }); return (await call('/api/v1/auth/login', { method: 'POST', body: { tenant, email, password: 'password123' } })).json.token; };
  const mk = (mod, token, title, data, status) => call(`/api/v1/${mod}/records`, { method: 'POST', token, body: { title, data, status } });
  const patch = (mod, id, token, body) => call(`/api/v1/${mod}/records/${id}`, { method: 'PATCH', token, body });
  const get = async (mod, id, token) => (await call(`/api/v1/${mod}/records/${id}`, { token })).json;
  const list = async (mod, token, q = '') => (await call(`/api/v1/${mod}/records${q}`, { token })).json.items;
  const payCash = (mod, id, token) => call(`/api/v1/${mod}/records/${id}/pay-cash`, { method: 'POST', token });
  const notes = async (token) => (await call('/api/v1/notifications', { token })).json.map(n => n.title);
  return { base, call, reg, staffOf, mk, patch, get, list, payCash, notes, stop: async () => { server.closeAllConnections?.(); server.close(); await close(); } };
}
