// In-app notifications (+ live push via sockets, + optional email through SendGrid). Insert inside the caller's transaction; deliver after commit.
import { randomUUID } from 'node:crypto';
import webPush from 'web-push';
let emitter = () => {}; export const setEmitter = (f) => { emitter = f; };
export async function notify(q, tid, { userId = null, title, body = '', email = false }, after = []) {
  const r = (await q('insert into notifications(id,tenant_id,user_id,title,body) values ($1,$2,$3,$4,$5) returning *', [randomUUID(), tid, userId, title, body])).rows[0];
  let to = null; if (email && userId) to = (await q('select email from users where id=$1', [userId])).rows[0]?.email;
  after.push(async () => {
    emitter(tid, userId, r);
    if (to) sendEmail({ to, subject: title, text: body }).catch(() => {});
    await sendPush(q, tid, userId, title, body);
  });
  return r;
}

async function sendPush(q, tid, userId, title, body) {
  if (!userId || !process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return false;
  webPush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@oes.local', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  const subs = (await q('select id,endpoint,p256dh,auth from push_subscriptions where tenant_id=$1 and user_id=$2', [tid, userId])).rows;
  await Promise.allSettled(subs.map(async s => {
    try {
      await webPush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title, body, url: '/' }));
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await q('delete from push_subscriptions where id=$1', [s.id]);
    }
  }));
  return true;
}
export async function sendEmail({ to, subject, text }) {
  if (!process.env.SENDGRID_API_KEY || process.env.OES_MODE === 'local') return false; // no provider configured
  const r = await fetch('https://api.sendgrid.com/v3/mail/send', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.SENDGRID_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ personalizations: [{ to: [{ email: to }] }], from: { email: process.env.MAIL_FROM || 'no-reply@oes.local' }, subject, content: [{ type: 'text/plain', value: text || subject }] }) });
  return r.ok;
}
