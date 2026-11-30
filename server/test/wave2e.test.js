import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.js';
let t; test.before(async () => { t = await boot(); }); test.after(async () => { await t.stop(); });

test('Hospital lab: test catalogue, specimens, critical values, analyser import, worklist', async () => {
  const { call, reg, staffOf, mk, patch, get, notes } = t, a = await reg('lab1'), s = await staffOf('lab1', a.token); const p = (await mk('hosp', a.token, 'Ngozi', { kind: 'patient' })).json;
  await mk('hosp', a.token, 'Haemoglobin', { kind: 'labtest', code: 'HB', name: 'Haemoglobin', unit: 'g/dL', refLow: 12, refHigh: 16, criticalLow: 7 }); assert.equal((await mk('hosp', a.token, 'Dup', { kind: 'labtest', code: 'hb', name: 'x' })).status, 409);
  assert.equal((await mk('hosp', s, 'Bad', { kind: 'order', patient: p.id, type: 'lab', item: 'X', testCode: 'NOPE' })).status, 422); const ord = (await mk('hosp', s, 'FBC', { kind: 'order', patient: p.id, type: 'lab', item: 'Haemoglobin', testCode: 'HB' })).json;
  const sp = (await mk('hosp', s, 'Tube', { kind: 'specimen', order: ord.id })).json; assert.match(sp.data.barcode, /^SP\d{6}$/); assert.equal((await mk('hosp', s, 'R', { kind: 'result', order: ord.id, value: 6 })).status, 409, 'specimen not received yet');
  assert.equal((await patch('hosp', sp.id, s, { data: { state: 'rejected' } })).status, 409, 'rejection needs a reason'); assert.equal((await patch('hosp', sp.id, s, { data: { state: 'received' } })).json.data.state, 'received');
  assert.equal((await patch('hosp', sp.id, s, { data: { state: 'rejected', reason: 'late' } })).status, 409, 'a received specimen is final');
  const wl = (await call('/api/v1/hosp/lab/worklist', { token: s })).json; assert.deepEqual([wl.length, wl[0].specimen], [1, 'received']);
  const res = (await mk('hosp', s, 'Hb', { kind: 'result', order: ord.id, value: 6 })).json; assert.deepEqual([res.data.abnormal, res.data.critical, res.data.refLow, res.data.unit], [true, true, 12, 'g/dL'], 'ranges come from the catalogue'); assert.ok((await notes(a.token)).some(n => /CRITICAL result: FBC/.test(n))); assert.equal((await get('hosp', ord.id, a.token)).status, 2);
  const ord2 = (await mk('hosp', s, 'FBC2', { kind: 'order', patient: p.id, type: 'lab', item: 'Haemoglobin', testCode: 'HB' })).json, sp2 = (await mk('hosp', s, 'Tube2', { kind: 'specimen', order: ord2.id })).json; await patch('hosp', sp2.id, s, { data: { state: 'received' } });
  const imp = (rows) => call('/api/v1/hosp/lab/import', { method: 'POST', token: s, body: { results: rows } }); const r1 = (await imp([{ barcode: sp2.data.barcode, testCode: 'HB', value: 13 }, { barcode: 'SP000000', value: 1 }])).json; assert.deepEqual([r1.imported, r1.failed, r1.results[0].abnormal], [1, 1, false]);
  assert.equal((await imp([{ barcode: sp2.data.barcode, testCode: 'HB', value: 13 }])).json.duplicates, 1, 'analyser re-send is idempotent');
});

test('Hospital billing: tariffs, insurer co-pay split, claims lifecycle and summary', async () => {
  const { call, reg, staffOf, mk, patch, get, payCash } = t, a = await reg('bill1'), s = await staffOf('bill1', a.token); await mk('hosp', a.token, 'Consult', { kind: 'tariff', code: 'CONS', description: 'Consultation', price: 5000 }); await mk('hosp', a.token, 'AXA', { kind: 'insurer', name: 'AXA', copayPercent: 20 }); await mk('hosp', a.token, 'FullCover', { kind: 'insurer', name: 'FullCover', copayPercent: 0 });
  const pat = async (name, extra) => (await mk('hosp', a.token, name, { kind: 'patient', ...extra })).json, p = await pat('Insured Ada', { insurer: 'AXA', policyNo: 'P1' }), q = await pat('Covered Bo', { insurer: 'FullCover' }), z = await pat('Ghost', { insurer: 'Nobody' });
  const ch = (id, data) => mk('hosp', s, 'Charge', { kind: 'charge', patient: id, ...data }); assert.equal((await ch(p.id, { description: 'x' })).status, 400, 'amount or tariff'); assert.equal((await ch(p.id, { description: 'x', tariff: 'NOPE' })).status, 422); const c1 = (await ch(p.id, { description: 'Consultation', tariff: 'CONS', qty: 2 })).json; assert.equal(c1.data.amount, 5000);
  const bill = (await mk('hosp', s, 'Bill', { kind: 'bill', patient: p.id })).json; assert.deepEqual([bill.data.gross, bill.data.total, bill.data.insurerShare], [10000, 2000, 8000]); const claims = (await call('/api/v1/hosp/records?kind=claim', { token: a.token })).json.items; assert.deepEqual([claims.length, claims[0].data.amount, claims[0].data.state], [1, 8000, 'submitted']);
  const cl = claims[0], st = (state, extra = {}) => patch('hosp', cl.id, s, { data: { state, ...extra } }); assert.equal((await st('paid')).status, 409, 'cannot skip approval'); assert.equal((await st('rejected')).status, 409, 'reason needed'); assert.equal((await st('approved')).status, 200);
  assert.equal((await call('/api/v1/hosp/claims/summary', { token: s })).json.totalOutstanding, 8000); assert.equal((await st('paid')).status, 200); const sum = (await call('/api/v1/hosp/claims/summary', { token: s })).json; assert.deepEqual([sum.insurers[0].paid, sum.insurers[0].amounts.paid, sum.totalOutstanding], [1, 8000, 0]);
  assert.equal((await payCash('hosp', bill.id, s)).json.paid, true); assert.equal((await patch('hosp', bill.id, a.token, { data: { total: 1 } })).status, 409, 'billed amounts are frozen');
  await ch(q.id, { description: 'Consultation', tariff: 'CONS' }); const full = (await mk('hosp', s, 'Bill2', { kind: 'bill', patient: q.id })).json; assert.deepEqual([full.data.total, full.data.paid, full.data.settledBy], [0, true, 'insurer']);
  await ch(z.id, { description: 'x', amount: 1 }); assert.equal((await mk('hosp', s, 'Bill3', { kind: 'bill', patient: z.id })).status, 422, 'unknown insurer'); assert.equal((await mk('hosp', s, 'Bad claim', { kind: 'claim', patient: p.id, insurer: 'Nobody', amount: 1 })).status, 422);
});

test('Operating theatre: clash detection and WHO-style safety checklist', async () => {
  const { call, reg, mk, patch } = t, a = await reg('ot1'), p = (await mk('hosp', a.token, 'Surgical patient', { kind: 'patient' })).json, sg = (o = {}) => mk('hosp', a.token, 'Surgery', { kind: 'surgery', patient: p.id, procedure: 'Appendectomy', theatre: 'T1', surgeon: 'Dr S', start: '2030-06-01T10:00:00Z', minutes: 60, ...o });
  const s1 = (await sg()).json; assert.equal((await sg({ start: '2030-06-01T10:30:00Z', surgeon: 'Dr Z' })).status, 409, 'same theatre'); assert.equal((await sg({ start: '2030-06-01T10:30:00Z', theatre: 'T2' })).status, 409, 'same surgeon'); assert.equal((await sg({ start: '2030-06-01T11:00:00Z' })).status, 201, 'back to back is fine');
  assert.equal((await patch('hosp', s1.id, a.token, { status: 1 })).status, 409, 'checklist incomplete'); const ck = { consent: true, fasting: true, allergiesChecked: true, siteMarked: false }; assert.equal((await patch('hosp', s1.id, a.token, { data: { checklist: ck } })).status, 200); assert.equal((await patch('hosp', s1.id, a.token, { status: 1 })).status, 409);
  await patch('hosp', s1.id, a.token, { data: { checklist: { ...ck, siteMarked: true } } }); assert.equal((await patch('hosp', s1.id, a.token, { status: 1 })).status, 200); const done = await patch('hosp', s1.id, a.token, { status: 2 }); assert.ok(done.json.data.completedAt);
  const sch = (await call('/api/v1/hosp/theatre/schedule?date=2030-06-01', { token: a.token })).json; assert.equal(sch.theatres.T1.length, 2); assert.deepEqual([sch.theatres.T1[0].status, sch.theatres.T1[0].checklistComplete], ['completed', true]);
});
