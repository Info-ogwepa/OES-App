// Business rules for the remaining modules. Receives shared helpers from domain.js (avoids a circular import).
export default function make({ has, z, fail, find, lock, adjustStock, today, addDays, date, int, kind }) {
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  const schemas = {
    crm: z.discriminatedUnion('kind', [kind('contact', { email: z.string().email(), company: z.string().optional() }), kind('deal', { value: int.min(0), probability: int.min(0).max(100).default(10), contact: z.string().optional() })]),
    dms: kind('document', { name: z.string().min(1), version: int.positive().default(1), retainUntil: date.optional(), previousId: z.string().optional(), tags: z.array(z.string()).default([]) }),
    sis: z.discriminatedUnion('kind', [kind('class', { name: z.string(), capacity: int.positive() }), kind('student', { studentId: z.string(), class: z.string().optional() }), kind('result', { studentId: z.string(), subject: z.string(), score: z.number().min(0).max(100) })]),
    cms: z.object({ slug: z.string().regex(/^[a-z0-9-]+$/), body: z.string().default(''), publishAt: date.optional() }),
    rest: z.object({ table: z.string(), items: z.array(z.object({ name: z.string(), qty: int.positive(), price: int.min(0) })).min(1) }),
    hr: z.discriminatedUnion('kind', [kind('employee', { email: z.string().email(), salary: int.positive() }), kind('leave', { employee: z.string().email(), from: date, to: date }), kind('payroll', { month: z.string().regex(/^\d{4}-\d{2}$/) })]),
    pm: z.object({
      assignee: z.string().trim().min(1).max(160).optional(),
      estimateH: int.positive().optional(),
      dependsOn: z.string().optional(),
      description: z.string().max(2000).optional(),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
      startDate: date.optional(),
      dueDate: date.optional(),
      milestone: z.string().trim().min(1).max(120).optional(),
    }).superRefine((task, context) => {
      if (task.startDate && task.dueDate && task.dueDate < task.startDate) {
        context.addIssue({ code: 'custom', path: ['dueDate'], message: 'Due date must be on or after the start date' });
      }
    }),
    re: z.discriminatedUnion('kind', [kind('property', { address: z.string(), rent: int.positive() }), kind('lease', { property: z.string(), tenant: z.string(), start: date, end: date, rent: int.positive().optional() })]),
    fleet: z.discriminatedUnion('kind', [kind('vehicle', { plate: z.string(), odometer: int.min(0).default(0), lastService: int.min(0).default(0), serviceEvery: int.positive().default(10000) }), kind('trip', { plate: z.string(), driver: z.string(), distanceKm: int.positive() })]),
    mfg: z.discriminatedUnion('kind', [kind('bom', { product: z.string(), components: z.array(z.object({ sku: z.string(), qty: int.positive() })).min(1) }), kind('workorder', { product: z.string(), qty: int.positive() })]),
    mem: z.discriminatedUnion('kind', [kind('member', { email: z.string().email(), tier: z.string().default('none'), totalGiven: int.min(0).default(0) }), kind('donation', { member: z.string().email(), amount: int.positive(), fund: z.string().default('general') })]),
  };
  const tier = (t) => (t >= 1000000 ? 'gold' : t >= 250000 ? 'silver' : t >= 50000 ? 'bronze' : 'none');
  const validateDependency = async (c, currentId) => {
    if (c.data.kind || !c.data.dependsOn) return;
    if (currentId && c.data.dependsOn === currentId) throw fail(422, 'A task cannot depend on itself');
    const dependency = (await c.q(`select id,status from records where id::text=$1 and tenant_id=$2 and module='pm' and data->>'kind' is null for update`, [c.data.dependsOn, c.tenant.id])).rows[0];
    if (!dependency) throw fail(422, 'Unknown task dependency');
    if (!currentId) return;
    const cycle = (await c.q(`with recursive task_chain(id,depends_on) as (
      select id::text,data->>'dependsOn' from records
      where id::text=$1 and tenant_id=$2 and module='pm' and data->>'kind' is null
      union
      select parent.id::text,parent.data->>'dependsOn' from records parent
      join task_chain child on parent.id::text=child.depends_on
      where parent.tenant_id=$2 and parent.module='pm' and parent.data->>'kind' is null
    ) select 1 from task_chain where id=$3 limit 1`, [c.data.dependsOn, c.tenant.id, currentId])).rows.length;
    if (cycle) throw fail(422, 'Task dependencies cannot contain a cycle');
  };
  const consume = async (c) => { const b = (await find(c.q, c, `data->>'kind'='bom' and data->>'product'=$3`, [c.data.product]))[0]; for (const k of b.data.components) await adjustStock(c.q, c.tenant.id, k.sku, -k.qty * c.data.qty); c.data.consumed = true; };
  const hooks = {
    crm: {
      async create(c) {
        if (c.user.ownOnly && c.data.kind !== 'contact') throw fail(403, 'Forbidden');
        if (c.data.kind === 'contact' && (await find(c.q, c, `data->>'kind'='contact' and lower(data->>'email')=lower($3)`, [c.data.email])).length) throw fail(409, 'Contact already exists');
        if (c.data.kind === 'deal') c.data.weighted = Math.round(c.data.value * c.data.probability / 100);
      },
      async status(c) { if (c.data.kind === 'deal' && c.status === 2) { if (!(c.data.value > 0)) throw fail(409, 'A won deal needs a value'); Object.assign(c.data, { closedAt: today(), weighted: c.data.value }); await c.notify({ title: `Deal won: ${c.rec.title}`, body: `Value ${c.data.value}` }); } },
    },
    dms: {
      async update(c) { if (c.rec.status === 2) throw fail(409, 'Approved documents are immutable - create a new version'); },
      async status(c) { if (c.status === 2) { if (c.rec.owner_id === c.user.sub) throw fail(403, 'Four-eyes rule: someone else must approve this document'); Object.assign(c.data, { approvedBy: c.user.sub, approvedAt: today() }); } },
      async remove(c) { if (c.rec.data.retainUntil && c.rec.data.retainUntil > today()) throw fail(409, `Retention policy: keep until ${c.rec.data.retainUntil}`); },
    },
    sis: {
      async create(c) {
        const d = c.data;
        if (d.kind === 'student') { if ((await find(c.q, c, `data->>'kind'='student' and data->>'studentId'=$3`, [d.studentId])).length) throw fail(409, 'Student ID exists');
          if (d.class) { await lock(c.q, 'class:' + c.tenant.id + d.class); const k = (await find(c.q, c, `data->>'kind'='class' and data->>'name'=$3`, [d.class]))[0]; if (!k) throw fail(422, 'Unknown class');
            if ((await find(c.q, c, `data->>'kind'='student' and data->>'class'=$3`, [d.class])).length >= k.data.capacity) throw fail(409, 'Class is full'); } }
        if (d.kind === 'result') { if (!(await find(c.q, c, `data->>'kind'='student' and data->>'studentId'=$3`, [d.studentId])).length) throw fail(422, 'Unknown student');
          if ((await find(c.q, c, `data->>'kind'='result' and data->>'studentId'=$3 and data->>'subject'=$4`, [d.studentId, d.subject])).length) throw fail(409, 'Result already recorded');
          d.grade = d.score >= 70 ? 'A' : d.score >= 60 ? 'B' : d.score >= 50 ? 'C' : d.score >= 40 ? 'D' : 'F'; }
      },
      async status(c) {
        if (c.data.kind !== 'student') return;
        if (c.status === 1 && !c.data.class) throw fail(409, 'Assign a class before enrolment');
        if (c.status === 2) { const r = await find(c.q, c, `data->>'kind'='result' and data->>'studentId'=$3`, [c.data.studentId]); const avg = r.reduce((s, x) => s + x.data.score, 0) / (r.length || 1);
          if (!r.length || avg < 40) throw fail(409, `Graduation needs results with an average of at least 40 (current ${r.length ? avg.toFixed(1) : 'none'})`); c.data.average = Math.round(avg * 10) / 10; }
      },
    },
    cms: {
      async create(c) { if ((await find(c.q, c, `data->>'slug'=$3`, [c.data.slug])).length) throw fail(409, 'Slug already used'); },
      async status(c) { if (c.status === 1 && (!c.data.publishAt || c.data.publishAt < today())) throw fail(409, 'Set a publishAt date (today or later) before scheduling'); if (c.status === 2) c.data.publishedAt = today(); },
    },
    rest: {
      async create(c) {
        await lock(c.q, 'table:' + c.tenant.id + c.data.table);
        if ((await find(c.q, c, `data->>'table'=$3 and status<2`, [c.data.table])).length) throw fail(409, `Table ${c.data.table} already has an open order`);
        const sub = c.data.items.reduce((s, i) => s + i.qty * i.price, 0), service = Math.round(sub * Number(process.env.SERVICE_RATE || 0.1)); Object.assign(c.data, { subtotal: sub, service, total: sub + service }); c.status = 0;
      },
      async status(c) { if (c.status === 2) c.data.servedAt = new Date().toISOString(); },
    },
    hr: {
      async create(c) {
        const d = c.data;
        if (d.kind === 'employee') { if (!c.has(c.user, 'hr:employees')) throw fail(403, 'You are not allowed to manage employee pay records'); if ((await find(c.q, c, `data->>'kind'='employee' and lower(data->>'email')=lower($3)`, [d.email])).length) throw fail(409, 'Employee exists'); }
        if (d.kind === 'leave') {
          const n = days(d.from, d.to) + 1; if (n < 1) throw fail(400, 'to must not be before from'); d.days = n; const yr = d.from.slice(0, 4), cap = Number(process.env.HR_LEAVE_DAYS || 20);
          if (!(await find(c.q, c, `data->>'kind'='employee' and lower(data->>'email')=lower($3)`, [d.employee])).length) throw fail(422, 'Unknown employee');
          const mine = await find(c.q, c, `data->>'kind'='leave' and lower(data->>'employee')=lower($3) and left(data->>'from',4)=$4`, [d.employee, yr]);
          if (mine.some(l => l.data.from <= d.to && l.data.to >= d.from)) throw fail(409, 'Overlaps existing leave');
          const used = mine.reduce((s, l) => s + l.data.days, 0); if (used + n > cap) throw fail(409, `Leave balance exceeded (${cap - used} days left)`); d.balanceAfter = cap - used - n;
        }
        if (d.kind === 'payroll') {
          if (!c.has(c.user, 'hr:payroll')) throw fail(403, 'You are not allowed to run payroll'); await lock(c.q, 'payroll:' + c.tenant.id);
          if ((await find(c.q, c, `data->>'kind'='payroll' and data->>'month'=$3`, [d.month])).length) throw fail(409, 'Payroll already run for this month');
          const emps = (await find(c.q, c, `data->>'kind'='employee' and status>=1`, [])), rate = Number(process.env.HR_TAX_RATE || 0.1);
          if (!emps.length) throw fail(409, 'No active employees'); // tax is a flat configurable ILLUSTRATIVE rate, not statutory PAYE
          d.slips = emps.map(e => { const g = e.data.salary, pension = Math.round(g * 0.08), tax = Math.round((g - pension) * rate); return { email: e.data.email, gross: g, pension, tax, net: g - pension - tax }; });
          d.totals = d.slips.reduce((t, s) => ({ gross: t.gross + s.gross, pension: t.pension + s.pension, tax: t.tax + s.tax, net: t.net + s.net }), { gross: 0, pension: 0, tax: 0, net: 0 });
        }
      },
    },
    pm: {
      async create(c) { await validateDependency(c); },
      async update(c) { await validateDependency(c, c.rec.id); },
      async remove(c) {
        if (c.rec.data.kind) return;
        const dependent = (await c.q(`select title from records where tenant_id=$1 and module='pm' and data->>'kind' is null and data->>'dependsOn'=$2 limit 1`, [c.tenant.id, c.rec.id])).rows[0];
        if (dependent) throw fail(409, `Cannot delete this task; "${dependent.title}" depends on it`);
      },
      async status(c) {
        if (c.status >= 1 && c.data.dependsOn) { const d = (await c.q(`select title,status from records where id::text=$1 and tenant_id=$2 and module='pm' and data->>'kind' is null for update`, [c.data.dependsOn, c.tenant.id])).rows[0]; if (!d) throw fail(409, 'Task dependency no longer exists'); if (d.status !== 2) throw fail(409, `Blocked by "${d.title}"`); }
        if (c.status === 2) c.data.completedAt = today();
      },
    },
    re: {
      async create(c) {
        const d = c.data;
        if (d.kind === 'property' && (await find(c.q, c, `data->>'kind'='property' and data->>'address'=$3`, [d.address])).length) throw fail(409, 'Property exists');
        if (d.kind === 'lease') {
          await lock(c.q, 'lease:' + d.property); const p = (await find(c.q, c, `data->>'kind'='property' and id::text=$3`, [d.property]))[0]; if (!p) throw fail(422, 'Unknown property'); if (d.end <= d.start) throw fail(400, 'end must be after start');
          if ((await find(c.q, c, `data->>'kind'='lease' and data->>'property'=$3 and data->>'start'<$5 and data->>'end'>$4`, [d.property, d.start, d.end])).length) throw fail(409, 'Property already leased in that period');
          d.rent ??= p.data.rent; d.months = Math.max(1, Math.round(days(d.start, d.end) / 30.4375)); d.total = d.rent * d.months; c.status = 1;
        }
      },
      async status(c) { if (c.data.kind === 'lease' && c.status === 2) { { const e = new Date(Date.parse(c.data.end)); e.setUTCFullYear(e.getUTCFullYear() + 1); c.data.end = e.toISOString().slice(0, 10); } c.data.months += 12; c.data.total = c.data.rent * c.data.months; c.data.renewals = (c.data.renewals || 0) + 1; } },
    },
    fleet: {
      async create(c) {
        const d = c.data;
        if (d.kind === 'vehicle' && (await find(c.q, c, `data->>'kind'='vehicle' and data->>'plate'=$3`, [d.plate])).length) throw fail(409, 'Plate exists');
        if (d.kind === 'trip' && !(await find(c.q, c, `data->>'kind'='vehicle' and data->>'plate'=$3`, [d.plate])).length) throw fail(422, 'Unknown vehicle');
      },
      async status(c) {
        const d = c.data; if (d.kind !== 'trip') return;
        if (c.status === 1) { await lock(c.q, 'fleet:' + c.tenant.id); if ((await find(c.q, c, `data->>'kind'='trip' and status=1 and id<>$5 and (data->>'plate'=$3 or data->>'driver'=$4)`, [d.plate, d.driver, c.rec.id])).length) throw fail(409, 'Vehicle or driver is already on a trip'); }
        if (c.status === 2) { const v = (await find(c.q, c, `data->>'kind'='vehicle' and data->>'plate'=$3`, [d.plate], true))[0]; if (v) { const odo = v.data.odometer + d.distanceKm;
          await c.q(`update records set data=jsonb_set(data,'{odometer}',to_jsonb($1::int)) where id=$2`, [odo, v.id]); d.deliveredAt = new Date().toISOString();
          if (odo - v.data.lastService >= v.data.serviceEvery) await c.notify({ title: `Service due: ${d.plate}`, body: `${odo} km (last service ${v.data.lastService} km)` }); } }
      },
    },
    mfg: {
      async create(c) {
        const d = c.data;
        if (d.kind === 'bom' && (await find(c.q, c, `data->>'kind'='bom' and data->>'product'=$3`, [d.product])).length) throw fail(409, 'BOM exists for product');
        if (d.kind === 'workorder' && !(await find(c.q, c, `data->>'kind'='bom' and data->>'product'=$3`, [d.product])).length) throw fail(422, 'No BOM for this product');
      },
      async status(c) {
        if (c.data.kind !== 'workorder') return;
        if (c.status >= 1 && !c.data.consumed) await consume(c);
        if (c.status === 2) { const sku = c.data.product; const it = (await c.q(`select id,data from records where tenant_id=$1 and module='inv' and data->>'sku'=$2 for update`, [c.tenant.id, sku])).rows[0];
          if (it) await c.q(`update records set data=jsonb_set(data,'{qty}',to_jsonb($1::int)) where id=$2`, [it.data.qty + c.data.qty, it.id]);
          else await c.q(`insert into records(id,tenant_id,module,title,data,owner_id) values (gen_random_uuid(),$1,'inv',$2,$3,$4)`, [c.tenant.id, sku, JSON.stringify({ sku, qty: c.data.qty, reorderAt: 0, price: 0 }), c.user.sub]); c.data.producedAt = today(); }
      },
    },
    mem: {
      async create(c) {
        const d = c.data;
        if (d.kind === 'member' && (await find(c.q, c, `data->>'kind'='member' and lower(data->>'email')=lower($3)`, [d.email])).length) throw fail(409, 'Member exists');
        if (d.kind === 'donation') { if (!(await find(c.q, c, `data->>'kind'='member' and lower(data->>'email')=lower($3)`, [d.member])).length) throw fail(422, 'Unknown member'); d.total = d.amount; }
      },
      async paid(c) { // runs when a donation is paid: update member giving total and tier
        if (c.rec.data.kind !== 'donation') return; const m = (await find(c.q, c, `data->>'kind'='member' and lower(data->>'email')=lower($3)`, [c.rec.data.member], true))[0]; if (!m) return;
        const t = m.data.totalGiven + c.rec.data.amount; await c.q(`update records set data=data||$1::jsonb where id=$2`, [JSON.stringify({ totalGiven: t, tier: tier(t) }), m.id]); },
      async status(c) { if (c.data.kind === 'member' && c.status === 2 && c.data.tier !== 'gold') throw fail(409, 'Champion status needs gold tier giving'); },
    },
  };
  return { schemas, hooks };
}
