import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
process.env.OES_FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'oes-files-'));
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.js';
let t; test.before(async () => { t = await boot(); }); test.after(async () => { await t.stop(); });
const fx = (n) => fileURLToPath(new URL('./fixtures/' + n, import.meta.url));
const hasTesseract = (() => { try { execFileSync('tesseract', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const up = (id, tok, name, body, h = {}) => fetch(`${t.base}/api/v1/dms/records/${id}/file`, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'x-filename': encodeURIComponent(name), 'content-type': 'application/octet-stream', ...h }, body });
const down = (id, tok, q = '') => fetch(`${t.base}/api/v1/dms/records/${id}/file${q}`, { headers: { authorization: 'Bearer ' + tok } });
const pdfBytes = () => fs.readFileSync(fileURLToPath(new URL('../node_modules/pdf-parse/test/data/04-valid.pdf', import.meta.url)));
const docxBytes = () => fs.readFileSync(fileURLToPath(new URL('../node_modules/mammoth/test/test-data/single-paragraph.docx', import.meta.url)));

test('Document files: upload, type and content checks, malware scan, extraction (text, PDF, DOCX, OCR), dedupe, versions, audited download', async () => {
  const { call, reg, staffOf, mk, patch, get, list } = t, a = await reg('filedms'), s1 = await staffOf('filedms', a.token, 's1@x.io'), s2 = await staffOf('filedms', a.token, 's2@x.io');
  const doc = async (title, tok = a.token) => (await mk('dms', tok, title, { kind: 'document', name: title + '.x' })).json;
  const d1 = await doc('Report'), body = Buffer.from('Quarterly revenue forecast shows strong growth in the northern region. Contact finance for the forecast model.');
  const r1 = await up(d1.id, s1, 'report.txt', body); assert.equal(r1.status, 201); const j1 = await r1.json(); assert.equal(j1.textExtracted, true); assert.ok(j1.file.sha256 && j1.file.scan === 'builtin'); assert.ok(j1.wordCount > 10);
  const cur = await get('dms', d1.id, a.token); assert.equal(cur.data.checksum, j1.file.sha256); assert.ok(cur.data.autoTags.includes('revenue') || cur.data.autoTags.includes('forecast'));
  assert.equal((await call('/api/v1/dms/search?q=northern region growth', { token: s1 })).json[0].id, d1.id, 'file text is searchable');
  const dl = await down(d1.id, s1); assert.equal(dl.status, 200); assert.deepEqual(Buffer.from(await dl.arrayBuffer()), body); assert.match(dl.headers.get('content-disposition'), /attachment; filename\*=UTF-8''report\.txt/); assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
  const d2 = await doc('Copy'); assert.equal((await up(d2.id, s1, 'copy.txt', body)).status, 409, 'identical content is stored once');
  assert.equal((await up(d2.id, s1, 'virus.txt', Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'))).status, 422, 'malware rejected'); assert.equal((await up(d2.id, s1, 'run.exe', Buffer.from('MZ....'))).status, 415, 'type not allowed');
  assert.equal((await up(d2.id, s1, 'fake.png', Buffer.from('this is not a png'))).status, 415, 'content must match extension'); assert.equal((await up(d2.id, s1, 'empty.txt', Buffer.alloc(0))).status, 400);
  const p = await up(d2.id, s1, 'scan.pdf', pdfBytes()); assert.equal(p.status, 201); assert.ok((await get('dms', d2.id, a.token)).data.text.length > 10);
  const d3 = await doc('Minutes'), dx = await up(d3.id, s1, 'minutes.docx', docxBytes()); assert.equal(dx.status, 201); assert.match((await get('dms', d3.id, a.token)).data.text, /Walking on imported air/);
  if (hasTesseract) { const d4 = await doc('Invoice scan'), o = await up(d4.id, s1, 'invoice.png', fs.readFileSync(fx('ocr-test.png'))); assert.equal(o.status, 201); const oj = await o.json(); assert.equal(oj.file.ocr, 'done'); assert.match((await get('dms', d4.id, a.token)).data.text, /Invoice 4711/); assert.equal((await call('/api/v1/dms/search?q=4711', { token: s1 })).json[0].id, d4.id, 'scanned text is searchable');
    process.env.OES_OCR = 'off'; const d5 = await doc('No OCR'); assert.equal((await (await up(d5.id, s1, 'x.png', Buffer.concat([fs.readFileSync(fx('ocr-test.png')), Buffer.from('pad')]))).json()).file.ocr, 'off'); delete process.env.OES_OCR; }
  const d6 = await doc('Payroll export'), sens = await up(d6.id, s1, 'pay.txt', Buffer.from('Card on file 4111 1111 1111 1111 for bola@acme.io')); assert.equal(sens.status, 201); const sj = await sens.json(); assert.equal(sj.classification, 'confidential'); assert.ok(sj.sensitive.includes('payment-card'));
  assert.equal((await down(d6.id, s2)).status, 404, 'staff cannot download confidential files'); assert.equal((await down(d6.id, a.token)).status, 200);
  const d7 = await doc('Locked'); await call(`/api/v1/dms/records/${d7.id}/lock`, { method: 'POST', token: s1 }); assert.equal((await up(d7.id, s2, 'a.txt', Buffer.from('locked content here'))).status, 409, 'locked by another user'); assert.equal((await up(d7.id, s1, 'a.txt', Buffer.from('locked content here'))).status, 201);
  const d8 = await doc('Final'); await patch('dms', d8.id, a.token, { status: 1 }); await patch('dms', d8.id, s1, { status: 2 }); assert.equal((await up(d8.id, s1, 'a.txt', Buffer.from('too late to change'))).status, 409, 'approved is immutable');
  assert.equal((await up(d1.id, s1, 'report-v2.txt', Buffer.from('Second revision with different content for the same document.'))).status, 201); const files = (await call(`/api/v1/dms/records/${d1.id}/files`, { token: s1 })).json; assert.equal(files.length, 2);
  const old = await down(d1.id, s1, `?version=${files[1].id}`); assert.deepEqual(Buffer.from(await old.arrayBuffer()), body, 'older file versions stay downloadable'); assert.equal((await down(d1.id, s1, '?inline=1')).headers.get('content-disposition').startsWith('attachment'), true, 'text is never inline');
  const nextVersion = await call(`/api/v1/dms/records/${d1.id}/version`, { method: 'POST', token: s1 }); assert.equal(nextVersion.status, 201);
  assert.equal(nextVersion.json.data.version, 2); assert.equal(nextVersion.json.data.checksum, undefined); assert.equal(nextVersion.json.data.text, undefined); assert.equal(nextVersion.json.data.file, undefined, 'new version starts without the old file');
  assert.equal((await up(nextVersion.json.id, s1, 'report-v3.txt', Buffer.from('Third revision contains distinct searchable content.'))).status, 201, 'new versions accept uploads');
  const chain = (await call(`/api/v1/dms/records/${nextVersion.json.id}/versions`, { token: s1 })).json; assert.deepEqual(chain.map(version => version.version), [1, 2]);
  const pdfDl = await down(d2.id, s1, '?inline=1'); assert.match(pdfDl.headers.get('content-disposition'), /^inline/); const audit = (await call('/api/v1/audit', { token: a.token })).json; assert.ok(audit.some(x => x.action === 'file.upload') && audit.some(x => x.action === 'file.download'));
  const sh = (await call(`/api/v1/dms/records/${d1.id}/share`, { method: 'POST', token: s1, body: { maxViews: 2 } })).json; const pub = await fetch(t.base + sh.url + '/file'); assert.equal(pub.status, 200); assert.match(Buffer.from(await pub.arrayBuffer()).toString(), /Second revision/); const meta = (await call(sh.url)).json; assert.equal(meta.hasFile, true); assert.equal((await fetch(t.base + sh.url + '/file')).status, 410, 'view limit applies to downloads');
});

test('Upload limits and external virus scanner (fail closed)', async () => {
  const { reg, staffOf, mk } = t, a = await reg('filelim'), s = await staffOf('filelim', a.token), d = (await mk('dms', a.token, 'Big', { kind: 'document', name: 'big.x' })).json;
  process.env.OES_MAX_UPLOAD_MB = '1'; assert.equal((await up(d.id, s, 'big.txt', Buffer.alloc(2 * 1048576, 97))).status, 413, 'size limit'); delete process.env.OES_MAX_UPLOAD_MB;
  const node = process.execPath; for (const [script, status] of [['av-clean.js', 201], ['av-infected.js', 422], ['av-broken.js', 503]]) { process.env.OES_AV_COMMAND = `"${node}" "${fx(script)}" {file}`; const r = await up(d.id, s, 'doc.txt', Buffer.from('hello scanner ' + script)); assert.equal(r.status, status, script); if (status === 201) assert.equal((await r.json()).file.scan, 'clean'); }
  delete process.env.OES_AV_COMMAND;
});
