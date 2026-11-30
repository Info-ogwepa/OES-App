// Document file storage: uploads with type allow-list + content sniffing, malware scan hook, text extraction (text, PDF, DOCX) and OCR for images,
// content-addressed local storage (no cloud), audited download, and file download through share links.
import express, { Router } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mammoth from 'mammoth';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import { auth, moduleActive, requirePerm } from './middleware.js';
import { query, audit } from './db.js';
import { fail } from './domain.js';
import { updateRecord } from './resources.js';
import { rowVisible, rowOwned } from './visibility.js';
import { resolveShare } from './ops2.js';
import { byId } from './modules.js';
const run = promisify(execFile);
const TYPES = { txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', tif: 'image/tiff', tiff: 'image/tiff' };
const TEXTY = new Set(['txt', 'md', 'csv', 'json']), IMG = new Set(['png', 'jpg', 'jpeg', 'gif', 'tif', 'tiff']), ZIPPED = new Set(['docx', 'xlsx', 'pptx']);
const starts = (b, ...bytes) => bytes.every((x, i) => b[i] === x);
function sniff(b, ext) {
  if (ext === 'pdf') return b.slice(0, 5).toString() === '%PDF-'; if (ext === 'png') return starts(b, 0x89, 0x50, 0x4e, 0x47); if (ext === 'jpg' || ext === 'jpeg') return starts(b, 0xff, 0xd8, 0xff); if (ext === 'gif') return b.slice(0, 4).toString() === 'GIF8';
  if (ext === 'tif' || ext === 'tiff') return starts(b, 0x49, 0x49, 0x2a, 0) || starts(b, 0x4d, 0x4d, 0, 0x2a); if (ZIPPED.has(ext)) return starts(b, 0x50, 0x4b, 3, 4); return !b.slice(0, 4096).includes(0);
}
const dirOf = () => process.env.OES_FILES_DIR || path.join(process.cwd(), 'files'), pathOf = (tid, sha) => path.join(dirOf(), tid, sha.slice(0, 2), sha), MAX = () => Number(process.env.OES_MAX_UPLOAD_MB || 25) * 1048576;
function args(tpl, file) {
  const out = []; let value = '', quote = '', started = false;
  for (const ch of tpl.trim()) {
    if (quote) { if (ch === quote) quote = ''; else value += ch; started = true; continue; }
    if (ch === '"' || ch === "'") { quote = ch; started = true; continue; }
    if (/\s/.test(ch)) { if (started) { out.push(value); value = ''; started = false; } continue; }
    value += ch; started = true;
  }
  if (quote) throw new Error('Unclosed quote in OES_AV_COMMAND');
  if (started) out.push(value);
  return out.map(a => a === '{file}' ? file : a);
}
async function withTemp(buf, ext, fn) { const f = path.join(os.tmpdir(), `oes-${randomUUID()}.${ext}`); fs.writeFileSync(f, buf, { mode: 0o600 }); try { return await fn(f); } finally { fs.rmSync(f, { force: true }); } }
async function scan(buf, ext) { // built-in EICAR detection + optional external scanner (ClamAV etc.); an unavailable scanner rejects the upload (fail closed)
  if (buf.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')) throw fail(422, 'Malware detected: upload rejected');
  const cmd = process.env.OES_AV_COMMAND; if (!cmd) return 'builtin';
  return withTemp(buf, ext, async (f) => { try { const [bin, ...a] = args(cmd, f); await run(bin, a, { timeout: 60000 }); return 'clean'; } catch (e) { if (e.status) throw e; if (e.code === 1) throw fail(422, 'Malware detected: upload rejected'); throw fail(503, 'Virus scanner unavailable: upload rejected'); } });
}
async function ocr(buf, ext) { if (process.env.OES_OCR === 'off') return { text: '', ocr: 'off' }; const [bin, ...a0] = (process.env.OES_OCR_COMMAND || 'tesseract {file} stdout').trim().split(/\s+/);
  return withTemp(buf, ext, async (f) => { try { const { stdout } = await run(bin, a0.map(a => a === '{file}' ? f : a), { timeout: 90000, maxBuffer: 20 * 1048576 }); return { text: stdout, ocr: 'done' }; } catch (e) { return { text: '', ocr: e.code === 'ENOENT' ? 'unavailable' : 'failed' }; } }); }
export async function extract(buf, ext) {
  let text = '', o = 'n/a';
  if (TEXTY.has(ext)) text = buf.toString('utf8'); else if (ext === 'pdf') { try { text = (await pdf(buf)).text || ''; } catch { text = ''; } if (text.trim().length < 20) o = 'scanned-pdf-needs-image-ocr'; }
  else if (ext === 'docx') { try { text = (await mammoth.extractRawText({ buffer: buf })).value; } catch { text = ''; } } else if (IMG.has(ext)) ({ text, ocr: o } = await ocr(buf, ext));
  return { text: text.replace(/\0/g, '').replace(/[ \t]+\n/g, '\n').trim().slice(0, 200000), ocr: o };
}
const h = (fn) => (req, res, next) => fn(req, res).catch(next);
const guard = (q, r, n) => { q.params.mod = 'dms'; moduleActive(q, r, n); };
export const files = Router(), publicFiles = Router();
async function loadDoc(q) { const d = (await query(`select * from records where id::text=$1 and tenant_id=$2 and module='dms' and data->>'kind'='document'`, [q.params.rid, q.tenant.id])).rows[0]; if (!d || !rowVisible(q.user, d) || !rowOwned(q.user, d)) throw fail(404, 'Not found'); return d; }
files.post('/dms/records/:rid/file', auth, guard, requirePerm('dms:update'), (q, r, n) => express.raw({ type: () => true, limit: MAX() })(q, r, n), h(async (q, r) => {
  const doc = await loadDoc(q); if (doc.status === 2) throw fail(409, 'Approved documents are immutable - create a new version, then upload the file to it');
  const name = path.basename(decodeURIComponent(String(q.headers['x-filename'] || ''))).replace(/[\x00-\x1f\\/]/g, '').slice(0, 150), ext = (name.split('.').pop() || '').toLowerCase(), buf = q.body;
  if (!name || !Buffer.isBuffer(buf) || !buf.length) throw fail(400, 'Send the file as the request body with an x-filename header'); if (!TYPES[ext]) throw fail(415, `File type .${ext} is not allowed`); if (!sniff(buf, ext)) throw fail(415, 'The file content does not match its extension');
  const avStatus = await scan(buf, ext), sha = createHash('sha256').update(buf).digest('hex'), { text, ocr: ocrStatus } = await extract(buf, ext), id = randomUUID(), dest = pathOf(q.tenant.id, sha);
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 }); if (!fs.existsSync(dest)) fs.writeFileSync(dest, buf, { mode: 0o600 });
  const info = { id, name, mime: TYPES[ext], size: buf.length, sha256: sha, scan: avStatus, ocr: ocrStatus, uploadedAt: new Date().toISOString() };
  const updated = await updateRecord({ tenant: q.tenant, user: q.user, mod: byId.dms, id: doc.id, input: { data: { file: info, checksum: sha, ...(text ? { text } : {}) } } });
  await query('insert into files(id,tenant_id,record_id,name,mime,size,sha256,scan,ocr,uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [id, q.tenant.id, doc.id, name, info.mime, buf.length, sha, avStatus, ocrStatus, q.user.sub]);
  await audit(query, q.tenant.id, { actor: q.user.sub, action: 'file.upload', module: 'dms', target: doc.id, meta: { name, size: buf.length, sha256: sha, scan: avStatus } });
  r.status(201).json({ file: info, textExtracted: !!text, wordCount: updated.data.wordCount ?? 0, autoTags: updated.data.autoTags, sensitive: updated.data.sensitive, classification: updated.data.classification });
}));
files.get('/dms/records/:rid/files', auth, guard, requirePerm('dms:read'), h(async (q, r) => { const d = await loadDoc(q); r.json((await query('select id,name,mime,size,sha256,scan,ocr,created_at "uploadedAt" from files where record_id=$1 and tenant_id=$2 order by created_at desc', [d.id, q.tenant.id])).rows); }));
function send(res, tid, f, inline) { const p = pathOf(tid, f.sha256); if (!fs.existsSync(p)) throw fail(410, 'File content is missing from storage');
  res.setHeader('content-type', f.mime); res.setHeader('content-length', f.size); res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('cache-control', 'no-store'); res.setHeader('content-security-policy', "default-src 'none'; sandbox");
  res.setHeader('content-disposition', `${inline && /^(application\/pdf|image\/)/.test(f.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`); fs.createReadStream(p).pipe(res); }
files.get('/dms/records/:rid/file', auth, guard, requirePerm('dms:read'), h(async (q, r) => {
  const d = await loadDoc(q); const f = q.query.version ? (await query('select * from files where id::text=$1 and record_id=$2 and tenant_id=$3', [String(q.query.version), d.id, q.tenant.id])).rows[0] : (await query('select * from files where record_id=$1 and tenant_id=$2 order by created_at desc limit 1', [d.id, q.tenant.id])).rows[0];
  if (!f) throw fail(404, 'No file attached'); await audit(query, q.tenant.id, { actor: q.user.sub, action: 'file.download', module: 'dms', target: d.id, meta: { name: f.name } }); send(r, q.tenant.id, { ...f, size: Number(f.size), sha256: f.sha256 }, q.query.inline === '1'); }));
publicFiles.get('/public/share/:token/file', (q, r, n) => (async () => { const { doc, row } = await resolveShare(q.params.token, q.query.password); const f = (await query('select * from files where record_id=$1 order by created_at desc limit 1', [doc.id])).rows[0]; if (!f) throw fail(404, 'No file attached');
  await audit(query, row.tenant_id, { action: 'share.download', module: 'dms', target: doc.id }); send(r, row.tenant_id, { ...f, size: Number(f.size) }, false); })().catch(n));
