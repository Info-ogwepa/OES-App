// ESTATE MANAGEMENT (gated communities, residential estates, HOAs): units, residents, service charges, visitor gate, work orders,
// amenities, notices, AGM polls, utilities, incidents, vendors, expenses. Residents are own-only users linked to their unit by e-mail.
import { notify } from './notify.js';
export default function specsE(T) {
  const { z, fail, today, date, int, kind, has, isAdmin, L, other, byId, setData, staffOnly, randomBytes } = T;
  const LIMIT = () => Number(process.env.ESTATE_APPROVAL_LIMIT || 100000), plate = (p) => p.replace(/\s+/g, '').toUpperCase();
  const dt = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d/), hhmm = z.string().regex(/^\d\d:\d\d$/), n16 = (s) => s.slice(0, 16);
  const emailOf = async (c, uid) => (await c.q('select email from users where id=$1', [uid])).rows[0]?.email;
  const myUnits = async (c) => { const e = await emailOf(c, c.user.sub); return e ? (await other(c, 'estate', `data->>'kind'='resident' and lower(data->>'email')=lower($3)`, [e])).map(r => r.data.unit) : []; };
  const unitExists = async (c, n) => { if (!(await other(c, 'estate', `data->>'kind'='unit' and data->>'number'=$3`, [n])).length) throw fail(422, `Unknown unit ${n}`); };
  const forUnit = async (c, unit) => { const rs = await other(c, 'estate', `data->>'kind'='resident' and data->>'unit'=$3 and data->>'email' is not null`, [unit]); const out = [];
    for (const r of rs) { const u = (await c.q('select id from users where tenant_id=$1 and lower(email)=lower($2)', [c.tenant.id, r.data.email])).rows[0]; if (u) out.push(u.id); } return out; };
  const arrears = async (c, unit) => (await other(c, 'estate', `data->>'kind'='levy' and data->>'unit'=$3 and coalesce(data->>'paid','false')<>'true' and data->>'dueDate'<$4`, [unit, today()])).reduce((s, x) => s + x.data.total, 0);
  const own = (c, unit) => { /* residents may only act for their own unit */ };
  const RESIDENT_KINDS = new Set(['visitor', 'request', 'booking', 'vote', 'incident']);
  const schema = z.discriminatedUnion('kind', [
    L(kind('unit', { number: z.string().min(1), block: z.string().optional(), type: z.enum(['flat', 'duplex', 'terrace', 'detached', 'shop']).default('flat'), bedrooms: int.min(0).optional(), levyPlan: z.string().optional() })),
    L(kind('resident', { name: z.string().min(1), email: z.string().email().optional(), phone: z.string().optional(), unit: z.string(), role: z.enum(['owner', 'tenant', 'family']).default('owner'), since: date.optional(), vehicles: z.array(z.string()).default([]), emergencyContact: z.string().optional() })),
    L(kind('levyplan', { name: z.string().min(1), amount: int.positive(), frequency: z.enum(['monthly', 'quarterly', 'annual']).default('monthly') })),
    L(kind('levy', { unit: z.string(), period: z.string().regex(/^\d{4}-\d{2}$/), description: z.string().default('Service charge'), amount: int.positive(), dueDate: date.optional(), total: int.positive().optional(), lateFeeFor: z.string().optional() })),
    L(kind('visitor', { unit: z.string(), visitorName: z.string().min(1), vehiclePlate: z.string().optional(), purpose: z.string().default('visit'), expectedAt: dt, validHours: z.number().min(1).max(168).default(12), code: z.string().optional(), enteredAt: z.string().optional(), leftAt: z.string().optional() })),
    L(kind('blacklist', { name: z.string().optional(), plate: z.string().optional(), reason: z.string().min(3) })),
    L(kind('request', { unit: z.string().optional(), area: z.string().optional(), category: z.enum(['plumbing', 'electrical', 'security', 'cleaning', 'lift', 'other']).default('other'), description: z.string().min(3), priority: z.enum(['low', 'normal', 'urgent']).default('normal'),
      vendor: z.string().optional(), cost: int.min(0).optional(), approvedBy: z.string().optional(), resolution: z.string().optional(), slaDue: z.string().optional(), escalated: z.boolean().optional(), rating: int.min(1).max(5).optional(), closedAt: z.string().optional() })),
    L(kind('amenity', { name: z.string().min(1), capacity: int.positive(), feePerHour: int.min(0).default(0), openFrom: hhmm.default('08:00'), openTo: hhmm.default('22:00'), maxHours: int.positive().default(4) })),
    L(kind('booking', { amenity: z.string(), unit: z.string(), start: dt, end: dt, guests: int.min(1).default(1), total: int.positive().optional() })),
    L(kind('notice', { body: z.string().min(1), audience: z.enum(['all', 'owners', 'tenants']).default('all'), pinned: z.boolean().default(false), expiresAt: date.optional() })),
    L(kind('poll', { question: z.string().min(3), options: z.array(z.string().min(1)).min(2).max(10), closesAt: dt, requireGoodStanding: z.boolean().default(false) })),
    L(kind('vote', { poll: z.string(), option: int.min(0), unit: z.string().optional() })),
    L(kind('meter', { unit: z.string(), type: z.enum(['water', 'electricity', 'gas']), number: z.string().min(1) })),
    L(kind('reading', { meter: z.string(), value: z.number().min(0), readingDate: date.optional(), consumption: z.number().optional() })),
    L(kind('incident', { type: z.enum(['theft', 'fire', 'noise', 'accident', 'trespass', 'other']).default('other'), location: z.string().min(1), description: z.string().min(3), severity: z.enum(['low', 'medium', 'high']).default('low'), unit: z.string().optional() })),
    L(kind('vendor', { name: z.string().min(1), category: z.string().default('general'), phone: z.string().optional(), insuranceExpiry: date })),
    L(kind('expense', { category: z.string().min(1), amount: int.positive(), description: z.string().min(1), date: date.optional(), vendor: z.string().optional(), approvedBy: z.string().optional() }))]);
  return { estate: { schema, ownKinds: schema.options.map(o => o.shape.kind.value),
    own: {
      async create(c) {
        const d = c.data, k = d.kind, res = c.user.ownOnly;
        if (res && !RESIDENT_KINDS.has(k)) throw fail(403, 'Only estate management can create this');
        if (res && ['visitor', 'booking'].includes(k) && !(await myUnits(c)).includes(d.unit)) throw fail(403, 'You are not a registered resident of that unit');
        if (res && k === 'request' && d.unit && !(await myUnits(c)).includes(d.unit)) throw fail(403, 'You are not a registered resident of that unit');
        const u = async (n) => unitExists(c, n);
        if (k === 'unit' && (await other(c, 'estate', `data->>'kind'='unit' and data->>'number'=$3`, [d.number])).length) throw fail(409, 'Unit number exists');
        if (k === 'resident') { await u(d.unit); if (d.email && (await other(c, 'estate', `data->>'kind'='resident' and lower(data->>'email')=lower($3)`, [d.email])).length) throw fail(409, 'A resident with that e-mail exists');
          if (d.role === 'owner' && (await other(c, 'estate', `data->>'kind'='resident' and data->>'unit'=$3 and data->>'role'='owner'`, [d.unit])).length) throw fail(409, `Unit ${d.unit} already has an owner`);
          d.vehicles = d.vehicles.map(plate); for (const p of d.vehicles) { const o = (await other(c, 'estate', `data->>'kind'='resident' and data->'vehicles' ? $3`, [p]))[0]; if (o) throw fail(409, `Plate ${p} is registered to ${o.data.name}`); } }
        if (k === 'levyplan' && (await other(c, 'estate', `data->>'kind'='levyplan' and lower(data->>'name')=lower($3)`, [d.name])).length) throw fail(409, 'Plan exists');
        if (k === 'levy') { await u(d.unit); if ((await other(c, 'estate', `data->>'kind'='levy' and data->>'unit'=$3 and data->>'period'=$4 and data->>'description'=$5`, [d.unit, d.period, d.description])).length) throw fail(409, 'That charge was already raised for this unit and period'); d.total = d.amount; d.dueDate ||= d.period + '-10'; }
        if (k === 'visitor') { await u(d.unit); if (Number.isNaN(Date.parse(d.expectedAt))) throw fail(400, 'expectedAt must be a date-time'); const open = (await other(c, 'estate', `data->>'kind'='visitor' and data->>'unit'=$3 and status<2`, [d.unit])).length; if (open >= 10) throw fail(409, 'Too many active visitor passes for this unit');
          d.expectedAt = n16(d.expectedAt); d.code = String(100000 + randomBytes(3).readUIntBE(0, 3) % 900000); if (d.vehiclePlate) d.vehiclePlate = plate(d.vehiclePlate); c.status = 0; }
        if (k === 'blacklist' && !d.name && !d.plate) throw fail(400, 'Provide a name or a plate'); if (k === 'blacklist' && d.plate) d.plate = plate(d.plate);
        if (k === 'request') { if (d.unit) await u(d.unit); if (!d.unit && !d.area) throw fail(400, 'Provide a unit or a common area'); d.slaDue = new Date(Date.now() + { urgent: 4, normal: 48, low: 168 }[d.priority] * 36e5).toISOString(); c.status = 0; }
        if (k === 'amenity') { if ((await other(c, 'estate', `data->>'kind'='amenity' and lower(data->>'name')=lower($3)`, [d.name])).length) throw fail(409, 'Amenity exists'); if (d.openTo <= d.openFrom) throw fail(400, 'openTo must be after openFrom'); }
        if (k === 'booking') { await u(d.unit); const am = (await other(c, 'estate', `data->>'kind'='amenity' and lower(data->>'name')=lower($3)`, [d.amenity]))[0]; if (!am) throw fail(422, 'Unknown amenity'); const s = n16(d.start), e = n16(d.end);
          if (e <= s || s.slice(0, 10) !== e.slice(0, 10)) throw fail(400, 'A booking must start and end on the same day'); const hours = (Date.parse(e + ':00Z') - Date.parse(s + ':00Z')) / 36e5; if (hours > am.data.maxHours) throw fail(409, `Maximum booking is ${am.data.maxHours}h`);
          if (s.slice(11) < am.data.openFrom || e.slice(11) > am.data.openTo) throw fail(409, `${am.data.name} is open ${am.data.openFrom}-${am.data.openTo}`); if (d.guests > am.data.capacity) throw fail(409, `Capacity is ${am.data.capacity}`);
          if (res && (await arrears(c, d.unit)) > 0) throw fail(409, 'Please clear your overdue service charges before booking amenities');
          await c.q('select pg_advisory_xact_lock(hashtext($1))', [c.tenant.id + 'amenity:' + d.amenity]); if ((await other(c, 'estate', `data->>'kind'='booking' and lower(data->>'amenity')=lower($3) and status<2 and data->>'start'<$5 and data->>'end'>$4`, [d.amenity, s, e])).length) throw fail(409, 'That slot is already booked');
          d.start = s; d.end = e; if (am.data.feePerHour > 0) d.total = Math.ceil(hours) * am.data.feePerHour; c.status = 0; }
        if (k === 'poll') { if (Date.parse(d.closesAt) <= Date.now()) throw fail(400, 'closesAt must be in the future'); c.status = 0; }
        if (k === 'vote') { const p = await byId(c, 'estate', d.poll); if (!p || p.data.kind !== 'poll') throw fail(422, 'Unknown poll'); if (p.status === 2 || Date.parse(p.data.closesAt) <= Date.now()) throw fail(409, 'Voting is closed'); if (d.option >= p.data.options.length) throw fail(400, 'Unknown option');
          const units = await myUnits(c); const unit = d.unit || units[0]; if (!unit || !units.includes(unit)) throw fail(403, 'Only registered residents can vote (one vote per unit)'); if (p.data.requireGoodStanding && (await arrears(c, unit)) > 0) throw fail(409, 'Voting needs your service charges to be up to date');
          if ((await other(c, 'estate', `data->>'kind'='vote' and data->>'poll'=$3 and data->>'unit'=$4`, [d.poll, unit])).length) throw fail(409, 'Your unit has already voted'); d.unit = unit; }
        if (k === 'meter') { await u(d.unit); if ((await other(c, 'estate', `data->>'kind'='meter' and data->>'number'=$3`, [d.number])).length) throw fail(409, 'Meter exists'); }
        if (k === 'reading') { const m = await byId(c, 'estate', d.meter); if (!m || m.data.kind !== 'meter') throw fail(422, 'Unknown meter'); const last = (await other(c, 'estate', `data->>'kind'='reading' and data->>'meter'=$3 order by (data->>'value')::numeric desc limit 1`, [d.meter]))[0];
          if (last && d.value < last.data.value) throw fail(409, `Reading ${d.value} is below the previous reading ${last.data.value}`); d.consumption = last ? Math.round((d.value - last.data.value) * 100) / 100 : 0; d.readingDate ||= today(); }
        if (k === 'incident') { if (d.unit) await u(d.unit); if (d.severity === 'high') await c.notify({ title: `🚨 High-severity incident: ${d.type}`, body: `${d.location}: ${d.description.slice(0, 120)}` }); c.status = 0; }
        if (k === 'vendor' && (await other(c, 'estate', `data->>'kind'='vendor' and lower(data->>'name')=lower($3)`, [d.name])).length) throw fail(409, 'Vendor exists');
        if (k === 'expense') { if (d.amount > LIMIT() && !has(c.user, 'estate:approve')) throw fail(403, `Expenses above ${LIMIT()} need the estate:approve permission (committee)`); d.date ||= today(); if (d.amount > LIMIT()) d.approvedBy = c.user.name; }
      },
      async update(c) {
        const d = c.data, k = d.kind; if (k === 'vote') throw fail(409, 'Votes cannot be changed');
        if (k === 'request' && d.vendor) { const v = (await other(c, 'estate', `data->>'kind'='vendor' and lower(data->>'name')=lower($3)`, [d.vendor]))[0]; if (!v) throw fail(422, 'Unknown vendor'); if (v.data.insuranceExpiry < today()) throw fail(409, `${v.data.name}'s insurance expired on ${v.data.insuranceExpiry}`); }
        if (k === 'request' && d.cost > LIMIT() && !d.approvedBy) { if (!has(c.user, 'estate:approve')) throw fail(409, `Costs above ${LIMIT()} need committee approval (estate:approve)`); d.approvedBy = c.user.name; }
      },
      async status(c) { const d = c.data; if (d.kind === 'request') { if (c.status === 2) { if (!d.resolution) throw fail(409, 'Add a resolution note (data.resolution) before closing'); d.closedAt = new Date().toISOString(); }
          const ids = d.unit ? await forUnit(c, d.unit) : []; for (const id of ids) await notify(c.q, c.tenant.id, { userId: id, title: `Request update: ${c.rec.title}`, body: ['Open', 'In progress', 'Closed'][c.status] }, c.after); }
        if (d.kind === 'poll' && c.status === 2) d.closedAt = new Date().toISOString(); },
    } } };
}
