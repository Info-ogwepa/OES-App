// Wave 2 specs, part B: content, restaurant, inventory, HR, projects, helpdesk, events, real estate, fleet, manufacturing, membership.
export default function specsB(T) {
  const { z, fail, today, date, int, kind, has, isAdmin, adjustStock, L, other, byId, setData, mkRec, staffOnly, randomBytes } = T;
  const hm = (a, b) => { const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number); return Math.max(0, (h2 * 60 + m2) - (h1 * 60 + m1)) / 60; };
  const hours = (d) => { if (d.in && d.out) { d.hours = Math.round(hm(d.in, d.out) * 100) / 100; d.overtime = Math.max(0, Math.round((d.hours - 8) * 100) / 100); } };
  const month = (m) => ({ start: m + '-01', end: m + '-31' });
  return {
    // ---------------- Content: revision history with restore
    cms: { schema: L(z.object({ slug: z.string().regex(/^[a-z0-9-]+$/), body: z.string().default(''), publishAt: date.optional(), publishedAt: z.string().optional(), revisions: z.array(z.object({ body: z.string(), at: z.string(), by: z.string() })).default([]) })),
      pre: { async update(c) { if (c.rec.data.body != null && c.data.body !== c.rec.data.body) c.data.revisions = [{ body: c.rec.data.body, at: new Date().toISOString(), by: c.user.name }, ...(c.rec.data.revisions || [])].slice(0, 20); } } },
    // ---------------- Restaurant: menu prices and recipe-driven stock use
    rest: { ext: [L(kind('menuitem', { name: z.string().min(1), price: int.min(0), recipe: z.array(z.object({ sku: z.string(), qty: int.positive() })).default([]) }))], ownKinds: ['menuitem'],
      schema: L(z.object({ table: z.string(), items: z.array(z.object({ name: z.string(), qty: int.positive(), price: int.min(0).optional() })).min(1), consumed: z.boolean().optional() })),
      own: { async create(c) { const d = c.data; staffOnly(c); if ((await other(c, 'rest', `data->>'kind'='menuitem' and lower(data->>'name')=lower($3)`, [d.name])).length) throw fail(409, 'Menu item exists');
        for (const r of d.recipe) if (!(await other(c, 'inv', `data->>'sku'=$3`, [r.sku])).length) throw fail(422, `Unknown ingredient SKU ${r.sku}`); } },
      pre: { async create(c) { if (c.data.kind || !c.data.items) return; for (const i of c.data.items) if (i.price == null) { const m = (await other(c, 'rest', `data->>'kind'='menuitem' and lower(data->>'name')=lower($3)`, [i.name]))[0]; if (!m) throw fail(400, `Price needed: "${i.name}" is not on the menu`); i.price = m.data.price; } } },
      post: { async status(c) { if (c.data.kind || c.status !== 1 || c.data.consumed) return; for (const i of c.data.items) { const m = (await other(c, 'rest', `data->>'kind'='menuitem' and lower(data->>'name')=lower($3)`, [i.name]))[0]; for (const r of m?.data.recipe || []) await adjustStock(c.q, c.tenant.id, r.sku, -r.qty * i.qty); } c.data.consumed = true; } } },
    // ---------------- Inventory: purchase orders with average cost, cycle counts
    inv: { ext: [L(kind('po', { supplier: z.string().min(1), lines: z.array(z.object({ sku: z.string(), qty: int.positive(), cost: int.min(0) })).min(1) })), L(kind('count', { sku: z.string(), counted: int.min(0) }))], ownKinds: ['po', 'count'],
      schema: L(z.object({ sku: z.string().min(1), qty: int.min(0), reorderAt: int.min(0).default(0), price: int.min(0).default(0), cost: int.min(0).optional() })),
      own: { async create(c) { const d = c.data; staffOnly(c);
          if (d.kind === 'po') { for (const l of d.lines) if (!(await other(c, 'inv', `data->>'sku'=$3 and (data->>'kind' is null or data->>'kind'='item')`, [l.sku])).length) throw fail(422, `Unknown SKU ${l.sku}`); d.value = d.lines.reduce((s, l) => s + l.qty * l.cost, 0); c.status = 0; }
          if (d.kind === 'count') { const it = (await other(c, 'inv', `data->>'sku'=$3 and (data->>'kind' is null or data->>'kind'='item')`, [d.sku]))[0]; if (!it) throw fail(422, 'Unknown SKU'); d.systemQty = it.data.qty; d.variance = d.counted - it.data.qty; c.status = 0; } },
        async status(c) { const d = c.data;
          if (d.kind === 'po' && c.status >= 1 && !d.receivedAt) { for (const l of d.lines) { const { item, qty } = await adjustStock(c.q, c.tenant.id, l.sku, l.qty), old = qty - l.qty, cost = Math.round((old * (item.cost || 0) + l.qty * l.cost) / (old + l.qty));
              await c.q(`update records set data=jsonb_set(data,'{cost}',to_jsonb($1::int)) where tenant_id=$2 and module='inv' and data->>'sku'=$3 and (data->>'kind' is null or data->>'kind'='item')`, [cost, c.tenant.id, l.sku]); } d.receivedAt = new Date().toISOString(); }
          if (d.kind === 'count' && c.status === 2 && !d.appliedAt) { await c.q(`update records set data=jsonb_set(data,'{qty}',to_jsonb($1::int)), updated_at=now() where tenant_id=$2 and module='inv' and data->>'sku'=$3 and (data->>'kind' is null or data->>'kind'='item')`, [d.counted, c.tenant.id, d.sku]); d.appliedAt = new Date().toISOString(); } } } },
    // ---------------- HR: attendance with overtime, appraisals, promotion rule, overtime in payroll
    hr: { schema: z.discriminatedUnion('kind', [L(kind('employee', { email: z.string().email(), salary: int.positive() })), L(kind('leave', { employee: z.string().email(), from: date, to: date })), L(kind('payroll', { month: z.string().regex(/^\d{4}-\d{2}$/) })),
        L(kind('attendance', { employee: z.string().email(), date, in: z.string().regex(/^\d\d:\d\d$/), out: z.string().regex(/^\d\d:\d\d$/).optional() })), L(kind('review', { employee: z.string().email(), rating: int.min(1).max(5), period: z.string().min(1), comment: z.string().optional() }))]), ownKinds: ['attendance', 'review'],
      own: { async create(c) { const d = c.data; if (!has(c.user, 'hr:employees') && d.kind === 'review') throw fail(403, 'Appraisals need the hr:employees permission');
          if (!(await other(c, 'hr', `data->>'kind'='employee' and lower(data->>'email')=lower($3)`, [d.employee])).length) throw fail(422, 'Unknown employee');
          if (d.kind === 'attendance') { if ((await other(c, 'hr', `data->>'kind'='attendance' and lower(data->>'employee')=lower($3) and data->>'date'=$4`, [d.employee, d.date])).length) throw fail(409, 'Attendance already recorded for that day'); hours(d); }
          if (d.kind === 'review') d.reviewedAt = today(); },
        async update(c) { if (c.data.kind === 'attendance') hours(c.data); } },
      pre: { async status(c) { if (c.data.kind === 'employee' && c.status === 2 && !isAdmin(c.user)) { const since = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
          if (!(await other(c, 'hr', `data->>'kind'='review' and lower(data->>'employee')=lower($3) and (data->>'rating')::int>=4 and data->>'reviewedAt'>=$4`, [c.data.email, since])).length) throw fail(409, 'Promotion needs a review rated 4 or 5 within the last 12 months'); } } },
      post: { async create(c) { const d = c.data; if (d.kind !== 'payroll') return; const rate = Number(process.env.HR_TAX_RATE || 0.1); let touched = false;
          for (const s of d.slips) { const att = await other(c, 'hr', `data->>'kind'='attendance' and lower(data->>'employee')=lower($3) and data->>'date' like $4`, [s.email, d.month + '%']), ot = att.reduce((t, a) => t + (a.data.overtime || 0), 0);
            if (ot > 0) { touched = true; s.overtimeHours = ot; s.overtimePay = Math.round(s.gross / 160 * 1.5 * ot); s.gross += s.overtimePay; s.pension = Math.round(s.gross * 0.08); s.tax = Math.round((s.gross - s.pension) * rate); s.net = s.gross - s.pension - s.tax; } }
          if (touched) d.totals = d.slips.reduce((t, s) => ({ gross: t.gross + s.gross, pension: t.pension + s.pension, tax: t.tax + s.tax, net: t.net + s.net }), { gross: 0, pension: 0, tax: 0, net: 0 }); } } },
    // ---------------- Projects: timesheets with daily cap
    pm: { ext: [L(kind('timesheet', { task: z.string(), hours: z.number().min(0.25).max(24), date, note: z.string().optional() }))], ownKinds: ['timesheet'],
      own: { async create(c) { const d = c.data, t = await byId(c, 'pm', d.task); if (!t || t.data.kind) throw fail(422, 'Unknown task'); if (t.status === 2) throw fail(409, 'Task is already completed');
          const used = Number((await c.q(`select coalesce(sum((data->>'hours')::numeric),0) h from records where tenant_id=$1 and module='pm' and data->>'kind'='timesheet' and owner_id=$2 and data->>'date'=$3`, [c.tenant.id, c.user.sub, d.date])).rows[0].h);
          if (used + d.hours > 24) throw fail(409, `Daily limit exceeded (${used}h already logged for ${d.date})`); } } },
    // ---------------- Helpdesk: knowledge base, first-response tracking, CSAT
    help: { ext: [L(kind('article', { body: z.string().min(1), tags: z.array(z.string()).default([]) }))], ownKinds: ['article'], own: { async create(c) { staffOnly(c); } },
      schema: L(z.object({ priority: z.enum(['low', 'normal', 'urgent']).default('normal'), csat: int.min(1).max(5).optional(), firstResponseAt: z.string().optional(), firstResponseMinutes: z.number().optional(), escalated: z.boolean().optional(), slaDue: z.string().optional() })),
      post: { async commented(c) { const r = c.rec; if (r.data.kind || r.data.firstResponseAt || !has(c.user, 'help:update') || c.user.sub === r.owner_id) return; const m = Math.round((Date.now() - new Date(r.created_at).getTime()) / 6e4); await setData(c, r.id, { firstResponseAt: new Date().toISOString(), firstResponseMinutes: m }); } } },
    // ---------------- Events: paid tickets, QR/code check-in
    evt: { schema: z.discriminatedUnion('kind', [L(kind('event', { capacity: int.positive(), price: int.min(0).default(0) })), L(kind('ticket', { event: z.string(), holder: z.string(), code: z.string().optional(), used: z.boolean().optional(), usedAt: z.string().optional(), total: int.positive().optional() }))]),
      post: { async create(c) { const d = c.data; if (d.kind !== 'ticket') return; const ev = await byId(c, 'evt', d.event); d.code = randomBytes(4).toString('hex').toUpperCase(); d.used = false; if (ev.data.price > 0) d.total = ev.data.price; } } },
    // ---------------- Real estate: maintenance and monthly rent
    re: { schema: z.discriminatedUnion('kind', [L(kind('property', { address: z.string(), rent: int.positive() })), L(kind('lease', { property: z.string(), tenant: z.string(), start: date, end: date, rent: int.positive().optional() })),
        L(kind('maintenance', { property: z.string(), issue: z.string().min(1), priority: z.enum(['low', 'normal', 'urgent']).default('normal') })), L(kind('rent', { lease: z.string(), month: z.string().regex(/^\d{4}-\d{2}$/), amount: int.positive(), dueDate: z.string().optional(), total: int.positive().optional() }))]), ownKinds: ['maintenance', 'rent'],
      own: { async create(c) { const d = c.data; staffOnly(c);
          if (d.kind === 'maintenance') { const p = await byId(c, 're', d.property); if (!p || p.data.kind !== 'property') throw fail(422, 'Unknown property'); }
          if (d.kind === 'rent') { const l = await byId(c, 're', d.lease); if (!l || l.data.kind !== 'lease') throw fail(422, 'Unknown lease'); if ((await other(c, 're', `data->>'kind'='rent' and data->>'lease'=$3 and data->>'month'=$4`, [d.lease, d.month])).length) throw fail(409, 'Rent already raised for that month'); d.total = d.amount; d.dueDate = d.month + '-05'; } } } },
    // ---------------- Fleet: drivers, fuel efficiency, services
    fleet: { schema: z.discriminatedUnion('kind', [L(kind('vehicle', { plate: z.string(), odometer: int.min(0).default(0), lastService: int.min(0).default(0), serviceEvery: int.positive().default(10000) })), L(kind('trip', { plate: z.string(), driver: z.string(), distanceKm: int.positive() })),
        L(kind('driver', { name: z.string().min(1), licenseExpiry: date })), L(kind('fuel', { plate: z.string(), litres: z.number().positive(), cost: int.min(0), odometer: int.min(0), kmPerLitre: z.number().optional() })), L(kind('service', { plate: z.string(), odometer: int.min(0), notes: z.string().optional() }))]), ownKinds: ['driver', 'fuel', 'service'],
      own: { async create(c) { const d = c.data; staffOnly(c);
          if (d.kind === 'driver' && (await other(c, 'fleet', `data->>'kind'='driver' and lower(data->>'name')=lower($3)`, [d.name])).length) throw fail(409, 'Driver exists');
          if (d.kind === 'fuel' || d.kind === 'service') { const v = (await other(c, 'fleet', `data->>'kind'='vehicle' and data->>'plate'=$3`, [d.plate], true))[0]; if (!v) throw fail(422, 'Unknown vehicle'); if (d.odometer < v.data.odometer) throw fail(409, `Odometer ${d.odometer} is below the vehicle's last reading ${v.data.odometer}`);
            if (d.kind === 'fuel') { const prev = (await other(c, 'fleet', `data->>'kind'='fuel' and data->>'plate'=$3 order by (data->>'odometer')::int desc limit 1`, [d.plate]))[0]; if (prev && d.odometer > prev.data.odometer) d.kmPerLitre = Math.round((d.odometer - prev.data.odometer) / d.litres * 100) / 100; }
            await setData(c, v.id, d.kind === 'service' ? { odometer: d.odometer, lastService: d.odometer } : { odometer: d.odometer }); } } },
      post: { async create(c) { const d = c.data; if (d.kind !== 'trip') return; const dr = (await other(c, 'fleet', `data->>'kind'='driver' and lower(data->>'name')=lower($3)`, [d.driver]))[0]; if (dr && dr.data.licenseExpiry < today()) throw fail(409, `Driver licence expired on ${dr.data.licenseExpiry}`); } } },
    // ---------------- Manufacturing: quality gate, yield and scrap, material cost
    mfg: { schema: z.discriminatedUnion('kind', [L(kind('bom', { product: z.string(), components: z.array(z.object({ sku: z.string(), qty: int.positive() })).min(1), qcRequired: z.boolean().default(false) })),
        L(kind('workorder', { product: z.string(), qty: int.positive(), produced: int.min(0).optional(), consumed: z.boolean().optional() })), L(kind('qc', { workorder: z.string(), passed: z.boolean(), notes: z.string().optional() }))]), ownKinds: ['qc'],
      own: { async create(c) { staffOnly(c); const w = await byId(c, 'mfg', c.data.workorder); if (!w || w.data.kind !== 'workorder') throw fail(422, 'Unknown work order'); } },
      pre: { async status(c) {
          const d = c.data; if (d.kind !== 'workorder') return; c.skipPrev = true;
          const bom = (await other(c, 'mfg', `data->>'kind'='bom' and data->>'product'=$3`, [d.product]))[0]; let cost = 0;
          if (c.status >= 1 && !d.consumed) { for (const k of bom.data.components) { const { item } = await adjustStock(c.q, c.tenant.id, k.sku, -k.qty * d.qty); cost += (item.cost || 0) * k.qty * d.qty; } d.consumed = true; d.materialCost = cost; }
          if (c.status === 2) { if (bom.data.qcRequired && !(await other(c, 'mfg', `data->>'kind'='qc' and data->>'workorder'=$3 and data->>'passed'='true'`, [c.rec.id])).length) throw fail(409, 'A passed quality check is required before completion');
            const produced = d.produced ?? d.qty; if (produced > d.qty) throw fail(400, 'Produced quantity cannot exceed the planned quantity'); Object.assign(d, { produced, scrap: d.qty - produced, producedAt: today(), unitCost: produced ? Math.round((d.materialCost || 0) / produced) : 0 });
            const it = (await other(c, 'inv', `data->>'sku'=$3 and (data->>'kind' is null or data->>'kind'='item')`, [d.product], true))[0];
            if (it) await c.q(`update records set data=data||$1::jsonb, updated_at=now() where id=$2`, [JSON.stringify({ qty: it.data.qty + produced, cost: d.unitCost }), it.id]);
            else await c.q(`insert into records(id,tenant_id,module,title,data,owner_id) values (gen_random_uuid(),$1,'inv',$2,$3,$4)`, [c.tenant.id, d.product, JSON.stringify({ sku: d.product, qty: produced, reorderAt: 0, price: 0, cost: d.unitCost }), c.user.sub]); } } } },
    // ---------------- Membership: recurring pledges and groups
    mem: { schema: z.discriminatedUnion('kind', [L(kind('member', { email: z.string().email(), tier: z.string().default('none'), totalGiven: int.min(0).default(0) })), L(kind('donation', { member: z.string().email(), amount: int.positive(), fund: z.string().default('general'), pledge: z.string().optional(), month: z.string().optional(), total: int.positive().optional() })),
        L(kind('pledge', { member: z.string().email(), amount: int.positive(), fund: z.string().default('general') })), L(kind('group', { name: z.string().min(1) }))]), ownKinds: ['pledge', 'group'],
      own: { async create(c) { const d = c.data; staffOnly(c); if (d.kind === 'pledge' && !(await other(c, 'mem', `data->>'kind'='member' and lower(data->>'email')=lower($3)`, [d.member])).length) throw fail(422, 'Unknown member');
          if (d.kind === 'group' && (await other(c, 'mem', `data->>'kind'='group' and lower(data->>'name')=lower($3)`, [d.name])).length) throw fail(409, 'Group exists'); } } },
  };
}
