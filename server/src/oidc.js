// Generic OpenID Connect (authorization code flow) for SSO with Keycloak, Google, Microsoft Entra etc.
// Env: OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, OIDC_REDIRECT_URI, OIDC_TENANT, OIDC_ADMIN_EMAILS (comma list)
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { randomUUID, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { query, tx, audit } from './db.js';
import { SECRET, sign } from './auth.js';
let disc;
const cfg = () => { const e = process.env; if (!e.OIDC_ISSUER || !e.OIDC_CLIENT_ID || !e.OIDC_TENANT) throw Object.assign(new Error('SSO not configured'), { status: 501 }); return e; };
async function discovery(iss) { disc ||= await (await fetch(iss.replace(/\/$/, '') + '/.well-known/openid-configuration')).json(); return disc; }
export const oidc = Router();
oidc.get('/auth/oidc/login', async (req, res) => {
  const e = cfg(), d = await discovery(e.OIDC_ISSUER), nonce = randomBytes(12).toString('hex');
  const state = jwt.sign({ nonce }, SECRET, { expiresIn: '10m' });
  const u = new URL(d.authorization_endpoint); u.search = new URLSearchParams({ response_type: 'code', client_id: e.OIDC_CLIENT_ID, redirect_uri: e.OIDC_REDIRECT_URI, scope: 'openid email profile', state, nonce }).toString();
  res.redirect(u.toString());
});
oidc.get('/auth/oidc/callback', async (req, res) => {
  const e = cfg(), d = await discovery(e.OIDC_ISSUER); let st;
  try { st = jwt.verify(String(req.query.state), SECRET); } catch { return res.status(400).json({ title: 'Invalid state', status: 400 }); }
  const tr = await fetch(d.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: String(req.query.code), redirect_uri: e.OIDC_REDIRECT_URI, client_id: e.OIDC_CLIENT_ID, client_secret: e.OIDC_CLIENT_SECRET || '' }) });
  const tok = await tr.json(); if (!tok.id_token) return res.status(401).json({ title: 'SSO failed', status: 401 });
  const { payload } = await jwtVerify(tok.id_token, createRemoteJWKSet(new URL(d.jwks_uri)), { issuer: d.issuer, audience: e.OIDC_CLIENT_ID });
  if (payload.nonce !== st.nonce || !payload.email || payload.email_verified === false) return res.status(401).json({ title: 'SSO validation failed', status: 401 });
  const tid = e.OIDC_TENANT, admins = (e.OIDC_ADMIN_EMAILS || '').split(',').map(s => s.trim()).filter(Boolean);
  const user = await tx(async ({ query: q }) => {
    let u = (await q('select * from users where tenant_id=$1 and email=$2', [tid, payload.email])).rows[0];
    if (!u) { u = { id: randomUUID(), tenant_id: tid, email: payload.email, name: payload.name || payload.email, role: admins.includes(payload.email) ? 'admin' : 'customer' };
      await q('insert into users(id,tenant_id,email,name,role) values ($1,$2,$3,$4,$5)', [u.id, tid, u.email, u.name, u.role]); }
    await audit(q, tid, { actor: u.id, action: 'login.sso' }); return u; });
  res.redirect('/#sso=' + sign(user)); // SPA reads the fragment and removes it from the URL immediately
});
