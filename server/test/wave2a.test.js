import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.js';
let t; test.before(async () => { t = await boot(); }); test.after(async () => { await t.stop(); });

test('Documents: content intelligence, locks, multi-approval, share links, full-text search, versions/diff, legal hold, classification', async () => {
  const { call, reg, staffOf, mk, patch, get } = t, a = await reg('docs'), s1 = await staffOf('docs', a.token, 's1@x.io'), s2 = await staffOf('docs', a.token, 's2@x.io');
  const doc = (tok, title, data, st) => mk('dms', tok, title, { kind: 'document', name: title + '.txt', ...data }, st);
  const rich = (await doc(a.token, 'Contract', { text: 'The contract covers payment of invoice items. Contract terms: contract renewal. Contact bola@acme.io or +234 803 123 4567. Card 4111 1111 1111 1111.', checksum: 'abc12345' })).json;
  assert.ok(rich.data.sensitive.includes('payment-card') && rich.data.sensitive.includes('email') && rich.data.sensitive.includes('phone')); assert.equal(rich.data.classification, 'confidential'); assert.equal(rich.data.autoClassified, true); assert.equal(rich.data.autoTags[0], 'contract');
  assert.equal((await doc(a.token, 'Copy', { text: 'x', checksum: 'abc12345' })).status, 409, 'duplicate content'); assert.equal((await doc(s1, 'Secret', { classification: 'secret' })).status, 403, 'needs dms:classified');
  assert.equal((await t.list('dms', s1)).some(d => d.id === rich.id), false, 'confidential hidden from staff'); assert.equal((await call(`/api/v1/dms/records/${rich.id}`, { token: s1 })).status, 404);
  const memo = (await doc(a.token, 'Memo', { text: 'Quarterly revenue forecast shows growth in the northern region.\nSecond line.', requiredApprovals: 2 })).json;
  assert.equal((await call(`/api/v1/dms/records/${memo.id}`, { token: s1 })).json.id, memo.id, 'search results can be opened by id');
  const otherTenant = await reg('docs-other-tenant');
  assert.equal((await call(`/api/v1/dms/records/${memo.id}`, { token: otherTenant.token })).status, 404, 'record lookup is tenant scoped');
  assert.equal((await call(`/api/v1/dms/records/${memo.id}/lock`, { method: 'POST', token: s1 })).status, 200); assert.equal((await call(`/api/v1/dms/records/${memo.id}/lock`, { method: 'POST', token: s2 })).status, 409);
  assert.equal((await patch('dms', memo.id, s2, { title: 'Hijack' })).status, 409, 'locked by someone else'); assert.equal((await call(`/api/v1/dms/records/${memo.id}/unlock`, { method: 'POST', token: s2 })).status, 403); assert.equal((await call(`/api/v1/dms/records/${memo.id}/unlock`, { method: 'POST', token: s1 })).status, 200);
  await patch('dms', memo.id, a.token, { status: 1 }); const A = (tok) => call(`/api/v1/dms/records/${memo.id}/approve`, { method: 'POST', token: tok });
  assert.equal((await A(a.token)).status, 403, 'author cannot approve'); assert.deepEqual([(await A(s1)).json.approved, (await A(s1)).status], [false, 409]); const fin = (await A(s2)).json; assert.equal(fin.approved, true); assert.equal((await get('dms', memo.id, a.token)).status, 2);
  const sh = (await call(`/api/v1/dms/records/${memo.id}/share`, { method: 'POST', token: s1, body: { password: 'secret1', maxViews: 1 } })).json; assert.ok(sh.url);
  assert.equal((await call(sh.url)).status, 401); const pub = await call(sh.url + '?password=secret1'); assert.equal(pub.status, 200); assert.match(pub.json.text, /Quarterly revenue/); assert.equal((await call(sh.url + '?password=secret1')).status, 410, 'view limit');
  assert.equal((await call(`/api/v1/dms/records/${rich.id}/share`, { method: 'POST', token: a.token })).status, 403, 'confidential cannot be shared'); assert.equal((await call('/api/v1/public/share/not-a-token')).status, 404);
  const hit = (await call('/api/v1/dms/search?q=revenue forecast', { token: s1 })).json; assert.equal(hit[0].id, memo.id); assert.match(hit[0].snippet, /<<.*>>/); assert.equal((await call('/api/v1/dms/search?q=contract renewal', { token: s1 })).json.length, 0, 'staff cannot search confidential'); assert.equal((await call('/api/v1/dms/search?q=contract renewal', { token: a.token })).json[0].id, rich.id);
  const v1 = (await doc(a.token, 'Policy', { text: 'line one\nline two\nline three' })).json, v2 = (await call(`/api/v1/dms/records/${v1.id}/version`, { method: 'POST', token: a.token })).json; await patch('dms', v2.id, a.token, { data: { text: 'line one\nline 2 changed\nline three\nline four' } });
  const diff = (await call(`/api/v1/dms/records/${v1.id}/diff?with=${v2.id}`, { token: a.token })).json; assert.deepEqual([diff.added, diff.removed], [2, 1]); const chain = (await call(`/api/v1/dms/records/${v2.id}/versions`, { token: a.token })).json; assert.deepEqual(chain.map(x => x.version), [1, 2]);
  assert.equal((await patch('dms', v1.id, s1, { data: { legalHold: true } })).status, 403); assert.equal((await patch('dms', v1.id, a.token, { data: { legalHold: true } })).status, 200); assert.equal((await call(`/api/v1/dms/records/${v1.id}`, { method: 'DELETE', token: a.token })).status, 409, 'legal hold');
});

test('DMS governance dashboard respects tenant and document classification visibility', async () => {
  const { call, reg, staffOf, mk, patch } = t, a = await reg('dms-dashboard'), staff = await staffOf('dms-dashboard', a.token, 'reviewer@x.io');
  const doc = (title, data = {}) => mk('dms', a.token, title, { kind: 'document', name: title + '.txt', ...data });
  const review = (await doc('Review queue')).json; await patch('dms', review.id, a.token, { status: 1 });
  const due = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10); await doc('Retention due', { retainUntil: due });
  await doc('Legal hold', { legalHold: true }); await doc('Restricted file', { classification: 'secret' });
  const dashboard = (await call('/api/v1/dms/dashboard', { token: staff })).json;
  assert.equal(dashboard.total, 3, 'classified documents are not counted for users without classified access');
  assert.equal(dashboard.review, 1); assert.equal(dashboard.dueSoon, 1); assert.equal(dashboard.legalHold, 1);
  assert.deepEqual(new Set(dashboard.queue.map(x => x.reason)), new Set(['Pending approval', 'Retention due soon']));
  const other = await reg('dms-dashboard-other'); assert.equal((await call('/api/v1/dms/dashboard', { token: other.token })).json.total, 0, 'dashboard is tenant scoped');
});

test('Hospital patient journey supports outpatient visits, diagnoses, vaccinations and operational dashboard', async () => {
  const { call, reg, staffOf, mk, patch } = t, a = await reg('patient-journey'), staff = await staffOf('patient-journey', a.token, 'clinician@x.io');
  await mk('hosp', a.token, 'Ward A bed', { kind: 'bed', ward: 'A', number: 'A1' });
  const patient = (await mk('hosp', a.token, 'Outpatient', { kind: 'patient' })).json;
  const day = new Date().toISOString().slice(0, 10), appointment = (await mk('hosp', staff, 'Clinic appointment', { kind: 'appointment', patient: patient.id, doctor: 'Dr Ada', start: `${day}T12:00:00Z` })).json;
  const visit = (await mk('hosp', staff, 'Walk-in', { kind: 'visit', patient: patient.id, clinician: 'Dr Ada', reason: 'Follow-up', appointment: appointment.id })).json;
  const diagnosis = (await mk('hosp', staff, 'Diagnosis', { kind: 'diagnosis', patient: patient.id, code: 'J06.9', description: 'Clinician-entered diagnosis' })).json;
  const vaccine = (await mk('hosp', staff, 'Immunisation', { kind: 'vaccination', patient: patient.id, vaccine: 'Example vaccine', dose: 'Dose 1', lot: 'LOT-1' })).json;
  assert.equal(visit.data.state, 'waiting'); assert.ok(visit.data.arrivedAt); assert.equal(diagnosis.data.state, 'active');
  assert.equal(vaccine.data.administeredAt, day); assert.equal((await mk('hosp', staff, 'Future dose', { kind: 'vaccination', patient: patient.id, vaccine: 'Example vaccine', dose: 'Dose 2', administeredAt: '2099-01-01' })).status, 400);
  assert.equal((await mk('hosp', staff, 'Duplicate check-in', { kind: 'visit', patient: patient.id, clinician: 'Dr Ada', reason: 'Follow-up', appointment: appointment.id })).status, 409);
  assert.equal((await mk('hosp', staff, 'Bad visit', { kind: 'visit', patient: patient.id, clinician: 'Dr Ada', reason: 'Review', appointment: 'unknown' })).status, 422);
  assert.equal((await patch('hosp', visit.id, staff, { data: { state: 'completed' } })).status, 409, 'visits cannot skip the in-progress stage');
  const inProgress = await patch('hosp', visit.id, staff, { data: { state: 'in-progress' } }); assert.ok(inProgress.json.data.startedAt);
  const complete = await patch('hosp', visit.id, staff, { data: { state: 'completed' } }); assert.ok(complete.json.data.completedAt);
  const timeline = (await call(`/api/v1/hosp/records/${patient.id}/timeline`, { token: staff })).json;
  assert.ok(timeline.events.some(x => x.type === 'diagnosis') && timeline.events.some(x => x.type === 'vaccination') && timeline.events.some(x => x.type === 'visit'));
  const dashboard = (await call('/api/v1/hosp/dashboard', { token: staff })).json;
  assert.deepEqual(dashboard.beds, { total: 1, occupied: 0, available: 1, occupancyPercent: 0 });
  assert.equal(dashboard.appointmentsToday, 1); assert.equal(dashboard.waitingVisits, 0);
  const other = await reg('patient-journey-other'); assert.equal((await call('/api/v1/hosp/dashboard', { token: other.token })).json.beds.total, 0);
});

test('Hospital: allergy and interaction safety, MAR, NEWS2 early warning, appointments, immutable notes, break-glass, timeline, census, discharge control', async () => {
  const { call, reg, staffOf, mk, patch, get, payCash, notes } = t, a = await reg('hms'), s = await staffOf('hms', a.token);
  await mk('hosp', a.token, 'Bed A1', { kind: 'bed', ward: 'Ward A', number: 'A1' }); await mk('hosp', a.token, 'Bed A2', { kind: 'bed', ward: 'Ward A', number: 'A2' });
  const p = (await mk('hosp', a.token, 'Ngozi Eze', { kind: 'patient', bed: 'A1', allergies: ['penicillin'], gender: 'female' })).json; assert.equal((await patch('hosp', p.id, a.token, { status: 1 })).status, 200);
  const ord = (item, extra = {}, tok = s) => mk('hosp', tok, item, { kind: 'order', patient: p.id, type: 'medication', item, ...extra });
  assert.equal((await ord('Penicillin V')).status, 409, 'allergy'); const w = (await ord('Warfarin 5mg')).json; assert.equal((await ord('Aspirin 75mg')).status, 409, 'interaction'); assert.equal((await ord('Aspirin 75mg', { overrideReason: 'Cardiology agreed' })).status, 409, 'staff lacks hosp:override');
  assert.equal((await ord('Aspirin 75mg', { overrideReason: 'Cardiology agreed' }, a.token)).json.data.overridden, true); assert.ok((await notes(a.token)).some(n => /Interaction override/.test(n)));
  const mar = (tok = s) => mk('hosp', tok, 'Dose', { kind: 'mar', patient: p.id, order: w.id, dose: '5mg' }); assert.equal((await mar()).status, 201); assert.equal((await mar()).status, 409, 'too soon'); assert.equal((await get('hosp', w.id, a.token)).status, 1);
  const outp = (await mk('hosp', a.token, 'Walk-in', { kind: 'patient' })).json; assert.equal((await mk('hosp', s, 'M', { kind: 'order', patient: outp.id, type: 'medication', item: 'Paracetamol' })).status, 409, 'not admitted');
  const vit = (v) => mk('hosp', s, 'Obs', { kind: 'vitals', patient: p.id, ...v }); const bad = await vit({ resp: 26, spo2: 90, sbp: 85, pulse: 135, temp: 39.5, consciousness: 'cvpu' }); assert.equal(bad.json.data.news2, 17); assert.equal(bad.json.data.risk, 'high'); assert.ok((await notes(a.token)).some(n => /URGENT.*NEWS2 17/.test(n)));
  const ok = await vit({ resp: 16, spo2: 98, sbp: 120, pulse: 70, temp: 37 }); assert.deepEqual([ok.json.data.news2, ok.json.data.risk], [0, 'low']); assert.equal((await get('hosp', p.id, a.token)).data.lastNews2, 0);
  const ap = (doctor, start, tok = s, pat = p.id) => mk('hosp', tok, 'Appt', { kind: 'appointment', patient: pat, doctor, start, minutes: 20 }); assert.equal((await ap('Dr A', '2030-05-01T10:00:00Z')).status, 201); assert.equal((await ap('Dr A', '2030-05-01T10:10:00Z', s, outp.id)).status, 409, 'doctor clash');
  assert.equal((await ap('Dr B', '2030-05-01T10:05:00Z')).status, 409, 'patient clash'); assert.equal((await ap('Dr A', '2030-05-01T10:20:00Z')).status, 201, 'back to back is fine');
  const note = (await mk('hosp', s, 'SOAP', { kind: 'note', patient: p.id, type: 'soap', text: 'Stable overnight, afebrile.' })).json; assert.equal((await patch('hosp', note.id, a.token, { data: { text: 'Changed' } })).status, 409); assert.equal((await call(`/api/v1/hosp/records/${note.id}`, { method: 'DELETE', token: a.token })).status, 409);
  assert.equal((await mk('hosp', s, 'Amend', { kind: 'note', patient: p.id, text: 'Amended: afebrile at 06:00', amends: note.id })).status, 201);
  const lab = (await mk('hosp', s, 'FBC', { kind: 'order', patient: p.id, type: 'lab', item: 'Haemoglobin' })).json; const res = (await mk('hosp', s, 'Hb', { kind: 'result', order: lab.id, value: 6.5, unit: 'g/dL', refLow: 12, refHigh: 16 })).json; assert.equal(res.data.abnormal, true); assert.equal((await get('hosp', lab.id, a.token)).status, 2); assert.ok((await notes(a.token)).some(n => /Abnormal result/.test(n)));
  const vip = (await mk('hosp', a.token, 'VIP Person', { kind: 'patient', restricted: true })).json; assert.equal((await t.list('hosp', s, '?kind=patient')).some(x => x.id === vip.id), false); assert.equal((await call(`/api/v1/hosp/records/${vip.id}/break-glass`, { method: 'POST', token: s, body: { reason: 'x' } })).status, 400);
  assert.equal((await call(`/api/v1/hosp/records/${vip.id}/break-glass`, { method: 'POST', token: s, body: { reason: 'Collapsed in corridor, need allergy info' } })).status, 200); assert.ok((await notes(a.token)).some(n => /Break-glass access: VIP Person/.test(n)));
  const tl = (await call(`/api/v1/hosp/records/${p.id}/timeline`, { token: s })).json; assert.ok(tl.events.length >= 8); assert.ok(tl.events.some(e => /ABNORMAL/.test(e.summary)) && tl.events.some(e => /NEWS2 17/.test(e.summary))); const cen = (await call('/api/v1/hosp/census', { token: s })).json; assert.deepEqual([cen.wards[0].beds, cen.wards[0].occupied, cen.wards[0].occupancyPercent, cen.admitted], [2, 1, 50, 1]);
  await mk('hosp', s, 'Bed fee', { kind: 'charge', patient: p.id, description: 'Bed day', qty: 2, amount: 5000 }); assert.equal((await patch('hosp', p.id, s, { status: 2 })).status, 409, 'unbilled charges'); const bill = (await mk('hosp', s, 'Bill', { kind: 'bill', patient: p.id })).json; assert.equal(bill.data.total, 10000);
  assert.equal((await patch('hosp', p.id, s, { status: 2 })).status, 409, 'unpaid bill'); assert.equal((await payCash('hosp', bill.id, s)).json.paid, true); assert.equal((await patch('hosp', p.id, s, { status: 2 })).status, 200);
  const sum = (await call(`/api/v1/hosp/records/${p.id}/discharge-summary`, { token: s })).json; assert.match(sum.text, /Allergies: penicillin/); assert.match(sum.text, /Warfarin 5mg 5mg/); assert.match(sum.text, /Hb: 6.5/);
});

test('Pharmacy: prescriptions, controlled drugs, first-expiry-first-out', async () => {
  const { call, reg, staffOf, mk } = t, a = await reg('rx1'), s = await staffOf('rx1', a.token);
  const b = (await mk('pharm', a.token, 'Morphine', { kind: 'batch', drug: 'Morphine', qty: 50, expiry: '2099-01-01', controlled: true })).json, D = (body) => call('/api/v1/pharm/dispense', { method: 'POST', token: s, body });
  assert.equal((await D({ batchId: b.id, qty: 1 })).status, 409, 'controlled needs prescription'); const rx = (await mk('pharm', s, 'Rx', { kind: 'rx', patient: 'P1', drug: 'morphine', qty: 10, refills: 1 })).json;
  assert.equal((await D({ batchId: b.id, qty: 15, rxId: rx.id })).json.prescriptionRemaining, 5); assert.equal((await D({ batchId: b.id, qty: 6, rxId: rx.id })).status, 409, 'over prescription');
  const other = (await mk('pharm', a.token, 'Para', { kind: 'batch', drug: 'Paracetamol', qty: 10, expiry: '2099-01-01' })).json; assert.equal((await D({ batchId: other.id, qty: 1, rxId: rx.id })).status, 409, 'wrong drug');
  assert.ok((await call('/api/v1/audit', { token: a.token })).json.some(x => x.action === 'dispense.controlled'));
  await mk('pharm', a.token, 'P2030', { kind: 'batch', drug: 'Ibuprofen', qty: 5, expiry: '2030-06-01' }); await mk('pharm', a.token, 'P2029', { kind: 'batch', drug: 'Ibuprofen', qty: 5, expiry: '2029-06-01' }); await mk('pharm', a.token, 'Old', { kind: 'batch', drug: 'Ibuprofen', qty: 5, expiry: '2001-01-01' });
  const f = (await call('/api/v1/pharm/fefo?drug=ibuprofen', { token: s })).json; assert.deepEqual(f.map(x => x.expiry), ['2029-06-01', '2030-06-01'], 'earliest expiry first, expired excluded');
});

test('CRM lead scoring and conversion', async () => {
  const { call, reg, mk, list } = t, a = await reg('crm2'), l = (await mk('crm', a.token, 'Bola', { kind: 'lead', name: 'Bola A', email: 'bola@x.io', source: 'referral', interest: 50 })).json;
  assert.equal(l.data.score, 75); assert.equal((await mk('crm', a.token, 'Dup', { kind: 'lead', name: 'B', email: 'BOLA@x.io' })).status, 409);
  const conv = (await call(`/api/v1/crm/records/${l.id}/convert`, { method: 'POST', token: a.token, body: { dealValue: 250000 } })).json; assert.equal(conv.deal.data.probability, 75); assert.equal(conv.deal.data.weighted, 187500); assert.equal(conv.contact.data.email, 'bola@x.io');
  assert.equal((await call(`/api/v1/crm/records/${l.id}/convert`, { method: 'POST', token: a.token })).status, 409, 'already converted'); assert.equal((await list('crm', a.token, '?kind=lead'))[0].status, 2);
});

test('CRM pipeline summary is tenant and owner scoped', async () => {
  const { call, reg, staffOf, mk, patch } = t, a = await reg('crm-pipeline');
  const lead = (await mk('crm', a.token, 'Qualified lead', { kind: 'lead', name: 'Bola', email: 'bola@x.io', source: 'referral', interest: 50 })).json;
  await mk('crm', a.token, 'New lead', { kind: 'lead', name: 'Ada', email: 'ada@x.io', source: 'cold', interest: 20 });
  const open = (await mk('crm', a.token, 'Open deal', { kind: 'deal', value: 1000, probability: 50 })).json;
  const won = (await mk('crm', a.token, 'Won deal', { kind: 'deal', value: 6000, probability: 40 })).json;
  await mk('crm', a.token, 'Team contact', { kind: 'contact', email: 'team@x.io' });
  await patch('crm', lead.id, a.token, { status: 2 }); await patch('crm', won.id, a.token, { status: 2 });
  const summary = (await call('/api/v1/crm/pipeline', { token: a.token })).json;
  assert.deepEqual(summary.contacts, { total: 1 });
  assert.deepEqual(summary.leads, { total: 2, active: 1, converted: 1, averageScore: 53 });
  assert.deepEqual(summary.deals, { total: 2, open: 1, won: 1, weightedValue: 500 });
  assert.deepEqual(summary.stages.map(({ leads, deals }) => [leads, deals]), [[1, 1], [0, 0], [1, 1]]);
  const customer = await staffOf('crm-pipeline', a.token, 'customer@x.io', 'customer');
  await mk('crm', customer, 'Private contact', { kind: 'contact', email: 'own@x.io' });
  const own = (await call('/api/v1/crm/pipeline', { token: customer })).json;
  assert.deepEqual(own.contacts, { total: 1 });
  assert.deepEqual(own.leads, { total: 0, active: 0, converted: 0, averageScore: 0 });
  assert.deepEqual(own.deals, { total: 0, open: 0, won: 0, weightedValue: 0 });
  const other = await reg('crm-other');
  assert.deepEqual((await call('/api/v1/crm/pipeline', { token: other.token })).json.contacts, { total: 0 });
  assert.deepEqual((await call('/api/v1/crm/pipeline', { token: other.token })).json.leads, { total: 0, active: 0, converted: 0, averageScore: 0 });
});
