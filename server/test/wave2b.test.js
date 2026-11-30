import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.js';
let t; test.before(async () => { t = await boot(); }); test.after(async () => { await t.stop(); });

test('Library: member limits, renewals, holds, fines and overdue notices', async () => {
  const { call, reg, mk, patch, get, list, payCash, notes } = t, a = await reg('lib2');
  await mk('lib', a.token, 'M1', { kind: 'member', memberId: 'M1', name: 'Ada', maxLoans: 1 }); await mk('lib', a.token, 'Book A', { kind: 'book', isbn: 'A', copies: 2 }); await mk('lib', a.token, 'Book B', { kind: 'book', isbn: 'B', copies: 1 });
  const loan = (isbn, member) => mk('lib', a.token, `Loan ${isbn}`, { kind: 'loan', isbn, member }); const l1 = (await loan('A', 'M1')).json; assert.equal((await loan('B', 'M1')).status, 409, 'loan limit');
  const renew = () => call(`/api/v1/lib/records/${l1.id}/renew`, { method: 'POST', token: a.token }); assert.equal((await renew()).json.renewals, 1); await mk('lib', a.token, 'Hold', { kind: 'hold', isbn: 'A', member: 'M2' }); assert.equal((await renew()).status, 409, 'someone is waiting');
  await patch('lib', l1.id, a.token, { data: { due: '2020-01-01' } }); const ret = await patch('lib', l1.id, a.token, { status: 2 }); assert.ok(ret.json.data.fine > 0); const fine = (await list('lib', a.token, '?kind=fine'))[0]; assert.equal(fine.data.total, ret.json.data.fine);
  assert.equal((await loan('A', 'M1')).status, 409, 'unpaid fine blocks borrowing'); await payCash('lib', fine.id, a.token); assert.equal((await loan('A', 'M1')).status, 201);
  const l3 = (await loan('B', 'M9')).json; await patch('lib', l3.id, a.token, { data: { due: '2020-01-01' } }); const jobs = (await call('/api/v1/admin/jobs/run', { method: 'POST', token: a.token })).json; assert.ok(jobs.loanNotices >= 1); assert.ok((await notes(a.token)).some(n => /Overdue: Loan B/.test(n)));
  assert.equal((await call('/api/v1/admin/jobs/run', { method: 'POST', token: a.token })).json.loanNotices, 0, 'jobs are idempotent');
});

test('Retail and library dashboards report live inventory, sales and circulation', async () => {
  const { call, reg, mk, patch, payCash } = t, a = await reg('dashboards');
  await mk('inv', a.token, 'Low stock', { kind: 'item', sku: 'LOW', qty: 2, reorderAt: 3, price: 500, cost: 200 });
  const shift = (await mk('pos', a.token, 'Morning', { kind: 'shift', cashier: 'Ada', openingFloat: 1000 })).json;
  const sale = (await mk('pos', a.token, 'Sale', { lines: [{ sku: 'LOW', qty: 1 }], shiftId: shift.id })).json;
  await payCash('pos', sale.id, a.token);
  const retail = (await call('/api/v1/pos/overview', { token: a.token })).json;
  assert.deepEqual([retail.products, retail.lowStock, retail.todaySales, retail.paidSales, retail.openShifts], [1, 1, 1, 1, 1]);
  assert.ok(retail.todayRevenue > 0);

  await mk('lib', a.token, 'Ada', { kind: 'member', memberId: 'M-1', name: 'Ada' });
  await mk('lib', a.token, 'Book', { kind: 'book', isbn: 'ISBN-1', copies: 2 });
  const loan = (await mk('lib', a.token, 'Loan', { kind: 'loan', isbn: 'ISBN-1', member: 'M-1' })).json;
  await patch('lib', loan.id, a.token, { data: { due: '2020-01-01' } });
  const library = (await call('/api/v1/lib/overview', { token: a.token })).json;
  assert.deepEqual([library.titles, library.copies, library.members, library.activeLoans, library.overdueCount], [1, 2, 1, 1, 1]);
  assert.equal(library.overdue[0].id, loan.id);
  assert.ok(library.overdue[0].daysLate > 0);
});

test('Organization admins customize module fields, workflow labels and dashboards', async () => {
  const { call, reg, mk, staffOf } = t, a = await reg('module-customization');
  const config = {
    customFields: [
      { key: 'ownerDepartment', label: 'Owner department', type: 'text', required: true, recordKind: 'page' },
      { key: 'reviewedOn', label: 'Reviewed on', type: 'date', required: false, recordKind: 'page' },
    ],
    statusLabels: ['Drafting', 'Scheduled', 'Published'],
    dashboard: { showOperationalSummary: false, showStatusCards: true, showRecordTypeCards: false, showRecentActivity: true },
  };
  const saved = await call('/api/v1/modules/cms/customization', { method: 'PUT', token: a.token, body: config });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json, config);
  const modules = (await call('/api/v1/modules', { token: a.token })).json;
  assert.equal(modules.length, 22);
  assert.deepEqual(modules.map(x => x.page), modules.map(x => `/#/modules/${x.id}`));
  const module = modules.find(x => x.id === 'cms');
  assert.deepEqual(module.statuses, config.statusLabels);
  assert.deepEqual(module.customization.dashboard, config.dashboard);
  const page = await mk('cms', a.token, 'Privacy policy', { slug: 'privacy-policy', body: 'Policy', customFields: { ownerDepartment: 'Legal', reviewedOn: '2026-11-30' } });
  assert.equal(page.status, 201);
  assert.deepEqual(page.json.data.customFields, { ownerDepartment: 'Legal', reviewedOn: '2026-11-30' });
  assert.equal((await mk('cms', a.token, 'Missing owner', { slug: 'missing-owner', body: '', customFields: { ownerDepartment: ' ' } })).status, 422);
  assert.equal((await mk('cms', a.token, 'Invalid date', { slug: 'invalid-date', body: '', customFields: { ownerDepartment: 'Legal', reviewedOn: 'not-a-date' } })).status, 422);
  assert.deepEqual((await call('/api/v1/cms/records', { token: a.token })).json.statuses, config.statusLabels);
  assert.deepEqual((await call('/api/v1/modules/cms/dashboard', { token: a.token })).json.statuses.map(x => x.label), config.statusLabels);
  const staff = await staffOf('module-customization', a.token, 'staff@customization.io');
  assert.equal((await call('/api/v1/modules/cms/customization', { method: 'PUT', token: staff, body: config })).status, 403);
  const other = await reg('module-customization-other');
  assert.deepEqual((await call('/api/v1/modules', { token: other.token })).json.find(x => x.id === 'cms').customization.customFields, []);
});

test('Library authors and LMS course content, assignments, submissions and reviews', async () => {
  const { reg, mk, list } = t, a = await reg('lms-content');
  const author = await mk('lib', a.token, 'Chinua Achebe', { kind: 'author', name: 'Chinua Achebe', nationality: 'Nigerian' });
  assert.equal(author.status, 201);
  const duplicateAuthor = await mk('lib', a.token, 'Duplicate', { kind: 'author', name: 'chinua achebe' });
  assert.equal(duplicateAuthor.status, 409);
  const book = await mk('lib', a.token, 'Things Fall Apart', { kind: 'book', isbn: '978-1', copies: 3, authors: ['Chinua Achebe'], genre: 'Fiction', rating: 9.2 });
  assert.equal(book.json.data.authors[0], 'Chinua Achebe');

  const course = (await mk('lms', a.token, 'Mathematics', { kind: 'course', code: 'MATH-1', category: 'STEM', level: 'beginner' })).json;
  assert.equal((await mk('lms', a.token, 'Duplicate course', { kind: 'course', code: 'math-1' })).status, 409);
  await mk('lms', a.token, 'Learner', { kind: 'enrollment', course: 'MATH-1', student: 'STU-1' });
  const lesson = await mk('lms', a.token, 'Fractions', { kind: 'lesson', course: 'MATH-1', section: 'Basics', order: 1, content: 'Learn fractions' });
  assert.equal(lesson.status, 201);
  const assignment = (await mk('lms', a.token, 'Practice', { kind: 'assignment', course: 'MATH-1', points: 20, instructions: 'Solve the exercise' })).json;
  assert.equal((await mk('lms', a.token, 'Unenrolled submission', { kind: 'submission', assignment: assignment.id, student: 'STU-2', response: 'Answer' })).status, 409);
  const submission = await mk('lms', a.token, 'Student response', { kind: 'submission', assignment: assignment.id, student: 'STU-1', response: 'My answer' });
  assert.equal(submission.status, 201);
  assert.ok(submission.json.data.submittedAt);
  assert.equal((await mk('lms', a.token, 'Duplicate response', { kind: 'submission', assignment: assignment.id, student: 'STU-1', response: 'Second answer' })).status, 409);
  assert.equal((await mk('lms', a.token, 'Review', { kind: 'review', course: 'MATH-1', student: 'STU-1', rating: 5 })).status, 201);
  assert.equal((await list('lms', a.token, '?kind=lesson')).length, 1);
});

test('Learning: enrolment-gated quizzes, attempt limits, automatic certificates', async () => {
  const { reg, mk, list } = t, a = await reg('lms2'); await mk('lms', a.token, 'Maths', { kind: 'course', code: 'C1' }); await mk('lms', a.token, 'E1', { kind: 'enrollment', course: 'C1', student: 'S1' });
  const qz = (await mk('lms', a.token, 'Quiz 1', { kind: 'quiz', course: 'C1', passMark: 50, maxAttempts: 2, questions: [{ q: '1+1', options: ['1', '2'], answer: 1 }, { q: '2+2', options: ['3', '4'], answer: 1 }] })).json;
  const at = (student, answers) => mk('lms', a.token, 'Attempt', { kind: 'attempt', quiz: qz.id, student, answers }); assert.equal((await at('S2', [1, 1])).status, 409, 'not enrolled'); assert.equal((await at('S1', [1])).status, 400);
  const f = (await at('S1', [0, 0])).json; assert.deepEqual([f.data.score, f.data.passed, f.data.attemptNo], [0, false, 1]); const p = (await at('S1', [1, 1])).json; assert.deepEqual([p.data.score, p.data.passed], [100, true]); assert.ok(p.data.certificate);
  assert.equal((await list('lms', a.token, '?kind=certificate')).length, 1); assert.equal((await at('S1', [1, 1])).status, 409, 'attempt limit'); assert.equal((await mk('lms', a.token, 'Quiz x', { kind: 'quiz', course: 'NOPE', questions: [{ q: 'a', options: ['x', 'y'], answer: 0 }] })).status, 422);
});

test('School: attendance, timetable clashes, fees block graduation', async () => {
  const { call, reg, staffOf, mk, patch, payCash } = t, a = await reg('sch2'), s = await staffOf('sch2', a.token);
  await mk('sis', a.token, 'JSS1', { kind: 'class', name: 'JSS1', capacity: 5 }); const st = (await mk('sis', a.token, 'Tola', { kind: 'student', studentId: 'S1', class: 'JSS1' })).json; await mk('sis', a.token, 'Kemi', { kind: 'student', studentId: 'S2', class: 'JSS1' });
  const att = (d, present) => mk('sis', a.token, 'Att', { kind: 'attendance', class: 'JSS1', date: d, present }); const r1 = (await att('2030-02-01', ['S1'])).json; assert.deepEqual([r1.data.absent, r1.data.rate], [['S2'], 50]); assert.equal((await att('2030-02-01', ['S1'])).status, 409); assert.equal((await att('2030-02-02', ['S9'])).status, 422);
  const les = (cls, teacher, day, start, end) => mk('sis', a.token, 'Lesson', { kind: 'lesson', class: cls, subject: 'X', teacher, day, start, end }); assert.equal((await les('JSS1', 'Mr T', 'mon', '08:00', '09:00')).status, 201); assert.equal((await les('JSS2', 'mr t', 'mon', '08:30', '09:30')).status, 409, 'teacher clash'); assert.equal((await les('JSS2', 'mr t', 'tue', '08:30', '09:30')).status, 201);
  assert.equal((await les('JSS1', 'Ms U', 'mon', '08:30', '08:45')).status, 409, 'class clash'); assert.equal((await les('JSS1', 'Ms U', 'mon', '09:00', '08:00')).status, 400);
  const fee = (await mk('sis', a.token, 'Term fee', { kind: 'fee', studentId: 'S1', term: 'T1', amount: 50000 })).json; assert.equal(fee.data.total, 50000); await mk('sis', a.token, 'Maths', { kind: 'result', studentId: 'S1', subject: 'Maths', score: 70 });
  await patch('sis', st.id, s, { status: 1 }); assert.equal((await patch('sis', st.id, s, { status: 2 })).status, 409, 'fees outstanding'); await payCash('sis', fee.id, s); assert.equal((await patch('sis', st.id, s, { status: 2 })).status, 200);
});

test('Content: revisions and restore; scheduled publishing and SLA escalation jobs', async () => {
  const { call, reg, mk, patch, get, notes } = t, a = await reg('cms2'), pg = (await mk('cms', a.token, 'Home', { slug: 'home', body: 'v1' })).json; assert.equal((await call('/api/v1/cms/records?kind=page', { token: a.token })).json.total, 1); await patch('cms', pg.id, a.token, { data: { body: 'v2' } }); const v3 = (await patch('cms', pg.id, a.token, { data: { body: 'v3' } })).json; assert.deepEqual(v3.data.revisions.map(r => r.body), ['v2', 'v1']);
  assert.equal((await call(`/api/v1/cms/records/${pg.id}/restore`, { method: 'POST', token: a.token, body: { index: 1 } })).json.data.body, 'v1'); assert.equal((await call(`/api/v1/cms/records/${pg.id}/restore`, { method: 'POST', token: a.token, body: { index: 9 } })).status, 404);
  const today = new Date().toISOString().slice(0, 10), sc = (await mk('cms', a.token, 'Sched', { slug: 'sched', publishAt: today })).json; assert.equal((await patch('cms', sc.id, a.token, { status: 1 })).status, 200);
  const tk = (await mk('help', a.token, 'Outage', { priority: 'normal' })).json; assert.equal((await call('/api/v1/help/records?kind=ticket', { token: a.token })).json.total, 1, 'ticket queue includes untyped support records'); await patch('help', tk.id, a.token, { data: { slaDue: '2020-01-01T00:00:00.000Z' } }); const j = (await call('/api/v1/admin/jobs/run', { method: 'POST', token: a.token })).json; assert.deepEqual([j.cmsPublished, j.ticketsEscalated], [1, 1]);
  assert.equal((await get('cms', sc.id, a.token)).status, 2); const e = await get('help', tk.id, a.token); assert.deepEqual([e.data.escalated, e.data.priority], [true, 'urgent']); assert.ok((await notes(a.token)).some(n => /SLA breached: Outage/.test(n)));
});

test('Restaurant (recipes, menu prices, split bill), Inventory (purchase orders, average cost, counts)', async () => {
  const { call, reg, mk, patch, get, list } = t, a = await reg('food'); await mk('inv', a.token, 'Tomato', { sku: 'TOM', qty: 10, price: 0, cost: 50 });
  assert.equal((await mk('rest', a.token, 'Bad', { kind: 'menuitem', name: 'X', price: 1, recipe: [{ sku: 'NOPE', qty: 1 }] })).status, 422); await mk('rest', a.token, 'Soup', { kind: 'menuitem', name: 'Soup', price: 2000, recipe: [{ sku: 'TOM', qty: 2 }] });
  const o1 = (await mk('rest', a.token, 'T1', { table: 'T1', items: [{ name: 'Soup', qty: 3 }] })).json; assert.equal(o1.data.items[0].price, 2000); assert.equal(o1.data.total, 6600); assert.equal((await mk('rest', a.token, 'T3', { table: 'T3', items: [{ name: 'Ghost', qty: 1 }] })).status, 400);
  assert.equal((await patch('rest', o1.id, a.token, { status: 1 })).status, 200); assert.equal((await list('inv', a.token))[0].data.qty, 4); const o2 = (await mk('rest', a.token, 'T2', { table: 'T2', items: [{ name: 'Soup', qty: 3 }] })).json; assert.equal((await patch('rest', o2.id, a.token, { status: 1 })).status, 409, 'not enough tomatoes');
  const sp = (n) => call(`/api/v1/rest/records/${o1.id}/split`, { method: 'POST', token: a.token, body: { parts: n } }); assert.deepEqual((await sp(4)).json.parts, [1650, 1650, 1650, 1650]); const seven = (await sp(7)).json.parts; assert.equal(seven.reduce((x, y) => x + y, 0), 6600); assert.equal(seven[0], 943); assert.equal(seven[6], 942);
  await mk('inv', a.token, 'Wood', { sku: 'WOOD', qty: 10, price: 100, cost: 50 }); assert.equal((await mk('inv', a.token, 'PO bad', { kind: 'po', supplier: 'S', lines: [{ sku: 'NOPE', qty: 1, cost: 1 }] })).status, 422);
  const po = (await mk('inv', a.token, 'PO-1', { kind: 'po', supplier: 'Timber Ltd', lines: [{ sku: 'WOOD', qty: 10, cost: 100 }] })).json; assert.equal(po.data.value, 1000); assert.equal((await patch('inv', po.id, a.token, { status: 1 })).status, 200);
  const wood = () => list('inv', a.token, '?q=WOOD').then(x => x.find(i => !i.data.kind && i.data.sku === 'WOOD')); let w = await wood(); assert.deepEqual([w.data.qty, w.data.cost], [20, 75]);
  const cnt = (await mk('inv', a.token, 'Count', { kind: 'count', sku: 'WOOD', counted: 18 })).json; assert.deepEqual([cnt.data.systemQty, cnt.data.variance], [20, -2]); await patch('inv', cnt.id, a.token, { status: 1 }); await patch('inv', cnt.id, a.token, { status: 2 }); w = await wood(); assert.equal(w.data.qty, 18);
  assert.equal((await call('/api/v1/inv/adjust', { method: 'POST', token: a.token, body: { sku: 'WOOD', delta: 0 } })).json.qty, 18, 'stock operations still target the item, not counts/POs');
});

test('HR: overtime, payroll with overtime, appraisal-gated promotion; Projects: timesheets and burn', async () => {
  const { call, reg, staffOf, mk, patch, list } = t, a = await reg('corp2'), s = await staffOf('corp2', a.token); const emp = (await mk('hr', a.token, 'E1', { kind: 'employee', email: 'e1@c.io', salary: 160000 }, 1)).json;
  const att = (email, date) => mk('hr', a.token, 'Att', { kind: 'attendance', employee: email, date, in: '08:00', out: '18:00' }); const at = (await att('e1@c.io', '2031-03-03')).json; assert.deepEqual([at.data.hours, at.data.overtime], [10, 2]); assert.equal((await att('e1@c.io', '2031-03-03')).status, 409); assert.equal((await att('nobody@c.io', '2031-03-04')).status, 422);
  const pr = (await mk('hr', a.token, 'Payroll', { kind: 'payroll', month: '2031-03' })).json, sl = pr.data.slips[0]; assert.deepEqual([sl.overtimeHours, sl.overtimePay, sl.gross, sl.pension, sl.tax, sl.net], [2, 3000, 163000, 13040, 14996, 134964]); assert.equal(pr.data.totals.gross, 163000);
  assert.equal((await patch('hr', emp.id, s, { status: 2 })).status, 409, 'needs a review'); assert.equal((await mk('hr', s, 'Rev', { kind: 'review', employee: 'e1@c.io', rating: 5, period: '2030' })).status, 403, 'appraisals need hr:employees');
  await mk('hr', a.token, 'Rev', { kind: 'review', employee: 'e1@c.io', rating: 3, period: '2030' }); assert.equal((await patch('hr', emp.id, s, { status: 2 })).status, 409, 'rating too low'); await mk('hr', a.token, 'Rev2', { kind: 'review', employee: 'e1@c.io', rating: 5, period: '2031' }); assert.equal((await patch('hr', emp.id, s, { status: 2 })).status, 200);
  const task = (await mk('pm', a.token, 'Build', { estimateH: 8 })).json, ts = (h, d) => mk('pm', a.token, 'Time', { kind: 'timesheet', task: task.id, hours: h, date: d }); assert.equal((await ts(5, '2031-01-01')).status, 201); assert.equal((await ts(20, '2031-01-01')).status, 409, 'daily cap');
  let burn = (await call(`/api/v1/pm/records/${task.id}/burn`, { token: a.token })).json; assert.deepEqual([burn.loggedH, burn.remainingH, burn.percent, burn.overBudget], [5, 3, 63, false]); await ts(4, '2031-01-02'); burn = (await call(`/api/v1/pm/records/${task.id}/burn`, { token: a.token })).json; assert.equal(burn.overBudget, true);
  assert.equal((await call('/api/v1/pm/progress', { token: a.token })).json.total, 1, 'timesheets are not counted as tasks'); await patch('pm', task.id, a.token, { status: 1 }); await patch('pm', task.id, a.token, { status: 2 }); assert.equal((await ts(1, '2031-01-03')).status, 409, 'completed task');
});
