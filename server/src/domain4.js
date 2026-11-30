// Production-depth wave 2: deeper rules for the remaining modules. Each spec ADDS record kinds / rules on top of the first-generation hooks,
// so existing API v1 requests keep working. `own` handlers serve the new kinds; `pre`/`post` run around the older hooks.
import { randomBytes } from 'node:crypto';
import specsB from './domain4b.js';
import specsC from './domain4c.js';
import specsE from './domain5.js';
export default function wave2(H) {
  const { z, fail, today, addDays, date, int, kind, has, isAdmin, adjustStock, hooks, schemas, ops } = H;
  const L = (o) => o.passthrough();
  const other = async (c, m, where, params = [], lk = false) => (await c.q(`select * from records where tenant_id=$1 and module=$2 and ${where}${lk ? ' for update' : ''}`, [c.tenant.id, m, ...params])).rows;
  const byId = async (c, m, id, lk = false) => (await other(c, m, 'id::text=$3', [String(id)], lk))[0];
  const setData = (c, id, patch, status) => c.q(`update records set data=data||$1::jsonb, status=coalesce($3,status), updated_at=now() where id=$2`, [JSON.stringify(patch), id, status ?? null]);
  const mkRec = async (c, m, title, data, status = 0, owner = null) => (await c.q(`insert into records(id,tenant_id,module,title,status,data,owner_id) values (gen_random_uuid(),$1,$2,$3,$4,$5,$6) returning *`, [c.tenant.id, m, title, status, JSON.stringify(data), owner])).rows[0];
  const staffOnly = (c) => { if (c.user?.ownOnly) throw fail(403, 'Forbidden'); };
  const T = { z, fail, today, addDays, date, int, kind, has, isAdmin, adjustStock, L, other, byId, setData, mkRec, staffOnly, randomBytes, ops };
  const specs = {
    // ------------------------------------------------ CRM: lead scoring
    crm: { ext: [L(kind('lead', { name: z.string().min(1), email: z.string().email().optional(), source: z.enum(['web', 'referral', 'event', 'cold']).default('web'), interest: int.min(0).max(100).default(0) }))], ownKinds: ['lead'],
      own: { async create(c) { const d = c.data; staffOnly(c);
        if (d.email && (await other(c, 'crm', `lower(data->>'email')=lower($3) and data->>'kind' in ('lead','contact')`, [d.email])).length) throw fail(409, 'A lead or contact with this e-mail already exists');
        d.score = Math.min(100, { referral: 40, event: 30, web: 20, cold: 10 }[d.source] + Math.round(d.interest * 0.5) + (d.email ? 10 : 0)); c.status = 0; } } },
    // ------------------------------------------------ Pharmacy: prescriptions, controlled drugs
    pharm: { schema: z.discriminatedUnion('kind', [L(kind('batch', { drug: z.string(), qty: int.min(0), expiry: date, controlled: z.boolean().default(false) })), L(kind('rx', { patient: z.string(), drug: z.string(), qty: int.positive(), refills: int.min(0).default(0), dispensed: int.min(0).default(0) }))]), ownKinds: ['rx'],
      own: { async create(c) { staffOnly(c); c.data.dispensed = 0; c.status = 0; } } },
    // ------------------------------------------------ Library: members, loan limits, holds, fines
    lib: { schema: z.discriminatedUnion('kind', [L(kind('author', { name: z.string().min(1), bio: z.string().optional(), nationality: z.string().optional() })),
        L(kind('book', { isbn: z.string(), copies: int.positive(), authors: z.array(z.string()).default([]), genre: z.string().optional(), description: z.string().optional(), rating: z.number().min(0).max(10).optional() })), L(kind('loan', { isbn: z.string(), member: z.string(), renewals: int.min(0).optional() })),
        L(kind('member', { memberId: z.string().min(1), name: z.string().min(1), maxLoans: int.positive().default(3) })), L(kind('hold', { isbn: z.string(), member: z.string() })), L(kind('fine', { member: z.string(), loan: z.string().optional(), amount: int.positive() }))]), ownKinds: ['author', 'member', 'hold', 'fine'],
      own: { async create(c) { const d = c.data;
        if (d.kind === 'author') { staffOnly(c); if ((await other(c, 'lib', `data->>'kind'='author' and lower(data->>'name')=lower($3)`, [d.name])).length) throw fail(409, 'Author already exists'); }
        if (d.kind === 'member') { if ((await other(c, 'lib', `data->>'kind'='member' and data->>'memberId'=$3`, [d.memberId])).length) throw fail(409, 'Member ID exists'); }
        if (d.kind === 'hold') { if (!(await other(c, 'lib', `data->>'kind'='book' and data->>'isbn'=$3`, [d.isbn])).length) throw fail(422, 'Unknown ISBN'); }
        if (d.kind === 'fine') { staffOnly(c); d.total = d.amount; } } },
      post: { async create(c) { const d = c.data; if (d.kind !== 'loan') return; const m = (await other(c, 'lib', `data->>'kind'='member' and data->>'memberId'=$3`, [d.member]))[0]; if (!m) return; // enforced only for registered members (v1 compatible)
          if ((await other(c, 'lib', `data->>'kind'='loan' and data->>'member'=$3 and status=1`, [d.member])).length >= m.data.maxLoans) throw fail(409, `Loan limit reached (${m.data.maxLoans})`);
          if ((await other(c, 'lib', `data->>'kind'='fine' and data->>'member'=$3 and coalesce(data->>'paid','false')<>'true'`, [d.member])).length) throw fail(409, 'Unpaid fines: settle them before borrowing'); },
        async status(c) { const d = c.data; if (d.kind === 'loan' && c.status === 2 && d.fine > 0) await mkRec(c, 'lib', `Fine: ${c.rec.title}`, { kind: 'fine', member: d.member, loan: c.rec.id, amount: d.fine, total: d.fine }, 0, c.rec.owner_id); } } },
    // ------------------------------------------------ Learning: quizzes, attempts, certificates
    lms: { schema: z.discriminatedUnion('kind', [L(kind('course', { code: z.string(), category: z.string().optional(), level: z.enum(['beginner', 'intermediate', 'advanced']).optional(), instructor: z.string().optional(), description: z.string().optional() })),
        L(kind('lesson', { course: z.string(), section: z.string().default('Course content'), order: int.positive(), content: z.string().optional(), videoUrl: z.string().url().optional(), durationMinutes: int.min(0).default(0) })),
        L(kind('assignment', { course: z.string(), dueDate: date.optional(), points: int.positive().default(100), instructions: z.string().optional() })),
        L(kind('submission', { assignment: z.string(), student: z.string(), response: z.string().min(1), submittedAt: z.string().optional(), grade: int.min(0).optional(), feedback: z.string().optional() })),
        L(kind('review', { course: z.string(), student: z.string(), rating: int.min(1).max(5), comment: z.string().optional() })),
        L(kind('enrollment', { course: z.string(), student: z.string() })),
        L(kind('quiz', { course: z.string(), passMark: int.min(1).max(100).default(60), maxAttempts: int.positive().default(3), questions: z.array(z.object({ q: z.string(), options: z.array(z.string()).min(2), answer: int.min(0) })).min(1) })),
        L(kind('attempt', { quiz: z.string(), student: z.string(), answers: z.array(int.min(0)).min(1) })), L(kind('certificate', { student: z.string(), course: z.string(), code: z.string(), quiz: z.string().optional(), score: z.number().optional() }))]), ownKinds: ['course', 'lesson', 'assignment', 'submission', 'review', 'quiz', 'attempt', 'certificate'],
      own: { async create(c) { const d = c.data;
        if (d.kind === 'course' && (await other(c, 'lms', `data->>'kind'='course' and lower(data->>'code')=lower($3)`, [d.code])).length) throw fail(409, 'Course code already exists');
        if (d.kind === 'lesson' || d.kind === 'assignment') { staffOnly(c); if (!(await other(c, 'lms', `data->>'kind'='course' and data->>'code'=$3`, [d.course])).length) throw fail(422, 'Unknown course'); }
        if (d.kind === 'submission') { const assignment = await byId(c, 'lms', d.assignment); if (!assignment || assignment.data.kind !== 'assignment') throw fail(422, 'Unknown assignment');
          if (!(await other(c, 'lms', `data->>'kind'='enrollment' and data->>'course'=$3 and data->>'student'=$4`, [assignment.data.course, d.student])).length) throw fail(409, 'Student is not enrolled in this course');
          if ((await other(c, 'lms', `data->>'kind'='submission' and data->>'assignment'=$3 and data->>'student'=$4`, [d.assignment, d.student])).length) throw fail(409, 'Submission already exists; edit the existing submission instead'); d.submittedAt = new Date().toISOString(); }
        if (d.kind === 'review') { if (!(await other(c, 'lms', `data->>'kind'='course' and data->>'code'=$3`, [d.course])).length) throw fail(422, 'Unknown course');
          if (!(await other(c, 'lms', `data->>'kind'='enrollment' and data->>'course'=$3 and data->>'student'=$4`, [d.course, d.student])).length) throw fail(409, 'Course reviews require an enrollment');
          if ((await other(c, 'lms', `data->>'kind'='review' and data->>'course'=$3 and data->>'student'=$4`, [d.course, d.student])).length) throw fail(409, 'A review already exists for this course and student'); }
        if (d.kind === 'quiz') { staffOnly(c); if (!(await other(c, 'lms', `data->>'kind'='course' and data->>'code'=$3`, [d.course])).length) throw fail(422, 'Unknown course'); if (d.questions.some(q => q.answer >= q.options.length)) throw fail(400, 'A question answer index is outside its options'); }
        if (d.kind === 'certificate') { if (!isAdmin(c.user)) throw fail(403, 'Certificates are issued automatically'); }
        if (d.kind === 'attempt') { const qz = await byId(c, 'lms', d.quiz); if (!qz || qz.data.kind !== 'quiz') throw fail(422, 'Unknown quiz'); if (d.answers.length !== qz.data.questions.length) throw fail(400, `Expected ${qz.data.questions.length} answers`);
          if (!(await other(c, 'lms', `data->>'kind'='enrollment' and data->>'course'=$3 and data->>'student'=$4`, [qz.data.course, d.student])).length) throw fail(409, 'Student is not enrolled in this course');
          const n = (await other(c, 'lms', `data->>'kind'='attempt' and data->>'quiz'=$3 and data->>'student'=$4`, [d.quiz, d.student])).length; if (n >= qz.data.maxAttempts) throw fail(409, `Attempt limit reached (${qz.data.maxAttempts})`);
          const right = d.answers.filter((a, i) => a === qz.data.questions[i].answer).length; d.score = Math.round(100 * right / d.answers.length); d.passed = d.score >= qz.data.passMark; d.attemptNo = n + 1;
          if (d.passed && !(await other(c, 'lms', `data->>'kind'='certificate' and data->>'course'=$3 and data->>'student'=$4`, [qz.data.course, d.student])).length) { const code = randomBytes(5).toString('hex').toUpperCase();
            await mkRec(c, 'lms', `Certificate: ${d.student}`, { kind: 'certificate', student: d.student, course: qz.data.course, code, quiz: qz.id, score: d.score }, 0, c.user.sub); d.certificate = code; } } } } },
    // ------------------------------------------------ School: fees, attendance, timetable
    sis: { schema: z.discriminatedUnion('kind', [L(kind('class', { name: z.string(), capacity: int.positive() })), L(kind('student', { studentId: z.string(), class: z.string().optional(), average: z.number().optional() })),
        L(kind('result', { studentId: z.string(), subject: z.string(), score: z.number().min(0).max(100), grade: z.string().optional() })), L(kind('fee', { studentId: z.string(), term: z.string(), amount: int.positive() })),
        L(kind('attendance', { class: z.string(), date, present: z.array(z.string()) })), L(kind('lesson', { class: z.string(), subject: z.string(), teacher: z.string(), day: z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']), start: z.string().regex(/^\d\d:\d\d$/), end: z.string().regex(/^\d\d:\d\d$/) }))]), ownKinds: ['fee', 'attendance', 'lesson'],
      own: { async create(c) { const d = c.data; staffOnly(c);
        if (d.kind === 'fee') { if (!(await other(c, 'sis', `data->>'kind'='student' and data->>'studentId'=$3`, [d.studentId])).length) throw fail(422, 'Unknown student'); d.total = d.amount; }
        if (d.kind === 'attendance') { if ((await other(c, 'sis', `data->>'kind'='attendance' and data->>'class'=$3 and data->>'date'=$4`, [d.class, d.date])).length) throw fail(409, 'Attendance already taken for that class and date');
          const roll = (await other(c, 'sis', `data->>'kind'='student' and data->>'class'=$3`, [d.class])).map(s => s.data.studentId); if (!roll.length) throw fail(422, 'Unknown or empty class'); const bad = d.present.find(p => !roll.includes(p)); if (bad) throw fail(422, `${bad} is not in class ${d.class}`);
          d.absent = roll.filter(r => !d.present.includes(r)); d.rate = Math.round(100 * d.present.length / roll.length); }
        if (d.kind === 'lesson') { if (d.end <= d.start) throw fail(400, 'end must be after start');
          if ((await other(c, 'sis', `data->>'kind'='lesson' and data->>'day'=$3 and data->>'start'<$5 and data->>'end'>$4 and (data->>'class'=$6 or lower(data->>'teacher')=lower($7))`, [d.day, d.start, d.end, d.class, d.teacher])).length) throw fail(409, 'Timetable clash for that class or teacher'); } } },
      pre: { async status(c) { if (c.data.kind === 'student' && c.status === 2 && !isAdmin(c.user) && (await other(c, 'sis', `data->>'kind'='fee' and data->>'studentId'=$3 and coalesce(data->>'paid','false')<>'true'`, [c.data.studentId])).length) throw fail(409, 'Outstanding fees: settle them before graduation'); } } },
  };
  const all = { ...specs, ...specsB(T), ...specsC(T), ...specsE(T) };
  for (const [mod, s] of Object.entries(all)) {
    const own = new Set(s.ownKinds || []), prev = hooks[mod] || {}, next = {};
    if (s.schema && s.ext) schemas[mod] = z.union([z.discriminatedUnion('kind', s.ext), s.schema]); else if (s.schema) schemas[mod] = s.schema; else if (s.ext) schemas[mod] = z.union([z.discriminatedUnion('kind', s.ext), schemas[mod]]);
    for (const ph of ['create', 'status', 'update', 'remove', 'paid', 'commented']) {
      if (!prev[ph] && !s.pre?.[ph] && !s.post?.[ph] && !s.own?.[ph]) continue;
      next[ph] = async (c) => { const k = c.data?.kind ?? c.rec?.data?.kind; if (own.has(k)) { await s.own?.[ph]?.(c); return; } await s.pre?.[ph]?.(c); if (c.skipPrev) return; await prev[ph]?.(c); await s.post?.[ph]?.(c); };
    }
    hooks[mod] = next;
  }
}
