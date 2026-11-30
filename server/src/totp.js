import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newSecret = () => { const b = randomBytes(20); let bits = '', out = ''; for (const x of b) bits += x.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += A[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; };
const dec = (s) => { let bits = ''; for (const c of s) bits += A.indexOf(c).toString(2).padStart(5, '0'); const o = []; for (let i = 0; i + 8 <= bits.length; i += 8) o.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(o); };
export function code(secret, t = Date.now()) { // RFC 6238, SHA-1, 6 digits, 30 s
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(t / 30000))); const h = createHmac('sha1', dec(secret)).update(c).digest(); const o = h[19] & 15;
  return String(((h[o] & 127) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1e6).padStart(6, '0'); }
export const verifyCode = (secret, c) => [-1, 0, 1].some(w => { const a = Buffer.from(code(secret, Date.now() + w * 30000)), b = Buffer.from(String(c)); return a.length === b.length && timingSafeEqual(a, b); });
export const uri = (secret, email) => `otpauth://totp/OES:${encodeURIComponent(email)}?secret=${secret}&issuer=OES`;
