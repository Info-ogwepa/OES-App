// Module-specific business rules. Each module can define a zod schema for record data and hooks run inside the DB transaction.
import { z } from 'zod';
import { query } from './db.js';
import { notify } from './notify.js';
import { has, isAdmin } from './authz.js';
export const fail = (status, message) => Object.assign(new Error(message), { status });
const TAX = Number(process.env.TAX_RATE || 0.075);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), int = z.number().int();
const today = () => new Date().toISOString().slice(0, 10), addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const lock = (q, k) => q('select pg_advisory_xact_lock(hashtext($1))', [k]);
const kind = (k, shape) => z.object({ kind: z.literal(k), ...shape });
export const schemas = {
  hotel: z.discriminatedUnion('kind', [kind('room', { number: z.string().min(1), type: z.string().default('standard'), rate: int.positive() }), kind('reservation', { room: z.string(), guest: z.string(), checkIn: date, checkOut: date })]),
  inv: z.object({ sku: z.string().min(1), qty: int.min(0), reorderAt: int.min(0).default(0), price: int.min(0).default(0) }),
  pos: z.object({ lines: z.array(z.object({ sku: z.string(), qty: int.positive() })).min(1) }),
  lib: z.discriminatedUnion('kind', [kind('book', { isbn: z.string(), copies: int.positive() }), kind('loan', { isbn: z.string(), member: z.string() })]),
  hosp: z.discriminatedUnion('kind', [kind('patient', { dob: date.optional(), gender: z.enum(['male', 'female', 'other', 'unknown']).optional(), bed: z.string().nullable().optional(), lastBed: z.string().optional() }), kind('bed', { ward: z.string(), number: z.string() })]),
  pharm: kind('batch', { drug: z.string(), qty: int.min(0), expiry: date }),
  fin: z.discriminatedUnion('kind', [kind('invoice', { client: z.string(), lines: z.array(z.object({ desc: z.string(), qty: int.positive(), unit: int.min(0) })).min(1) }), kind('journal', { lines: z.array(z.object({ account: z.string(), debit: int.min(0).default(0), credit: int.min(0).default(0) })).min(2) })]),
  lms: z.discriminatedUnion('kind', [kind('course', { code: z.string() }), kind('enrollment', { course: z.string(), student: z.string() })]),
  evt: z.discriminatedUnion('kind', [kind('event', { capacity: int.positive() }), kind('ticket', { event: z.string(), holder: z.string() })]),
  help: z.object({ priority: z.enum(['low', 'normal', 'urgent']).default('normal') }),
};
const find = async (q, ctx, where, params, lockRows = false) => (await q(`select * from records where tenant_id=$1 and module=$2 and ${where}${lockRows ? ' for update' : ''}`, [ctx.tenant.id, ctx.mod.id, ...params])).rows;
export async function adjustStock(q, tid, sku, delta) {
  const r = (await q(`select id,data from records where tenant_id=$1 and module='inv' and data->>'sku'=$2 and (data->>'kind' is null or data->>'kind'='item') for update`, [tid, sku])).rows[0];
  if (!r) throw fail(422, `Unknown SKU ${sku}`); const n = r.data.qty + delta; if (n < 0) throw fail(409, `Insufficient stock for ${sku}`);
  await q(`update records set data=jsonb_set(data,'{qty}',to_jsonb($1::int)), updated_at=now() where id=$2`, [n, r.id]); return { item: r.data, qty: n };
}
export const hooks = {
  hotel: { async create(c) {
    if (c.data.kind === 'room') { if (c.user.ownOnly) throw fail(403, 'Forbidden'); return; }
    await lock(c.q, 'hotel:' + c.tenant.id); const { room, checkIn, checkOut } = c.data, nights = Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 864e5);
    if (nights < 1) throw fail(400, 'checkOut must be after checkIn');
    const rm = (await find(c.q, c, `data->>'kind'='room' and data->>'number'=$3`, [room]))[0]; if (!rm) throw fail(422, 'Unknown room');
    const clash = (await find(c.q, c, `data->>'kind'='reservation' and data->>'room'=$3 and status<2 and data->>'checkIn'<$5 and data->>'checkOut'>$4`, [room, checkIn, checkOut])).length;
    if (clash) throw fail(409, 'Room is not available for those dates');
    Object.assign(c.data, { nights, rate: rm.data.rate, total: nights * rm.data.rate }); c.status = 0; } },
  inv: { async create(c) { if ((await find(c.q, c, `data->>'sku'=$3 and (data->>'kind' is null or data->>'kind'='item')`, [c.data.sku])).length) throw fail(409, 'SKU already exists'); } },
  pos: { async create(c) {
    let subtotal = 0; const lines = [];
    for (const l of c.data.lines) { const { item, qty } = await adjustStock(c.q, c.tenant.id, l.sku, -l.qty); subtotal += item.price * l.qty; lines.push({ ...l, price: item.price });
      if (qty <= item.reorderAt) await c.notify({ title: `Low stock: ${l.sku}`, body: `${qty} left (reorder at ${item.reorderAt})` }); }
    const tax = Math.round(subtotal * TAX); Object.assign(c.data, { lines, subtotal, tax, total: subtotal + tax }); c.status = 0; },
    async status(c) { if (c.status === 1 && !c.rec.data.paid) throw fail(409, 'Use a payment to mark a sale as paid'); } },
  lib: { async create(c) {
    if (c.data.kind === 'book') { if ((await find(c.q, c, `data->>'kind'='book' and data->>'isbn'=$3`, [c.data.isbn])).length) throw fail(409, 'ISBN already catalogued'); return; }
    const b = (await find(c.q, c, `data->>'kind'='book' and data->>'isbn'=$3`, [c.data.isbn], true))[0]; if (!b) throw fail(422, 'Unknown ISBN');
    const out = (await find(c.q, c, `data->>'kind'='loan' and data->>'isbn'=$3 and status=1`, [c.data.isbn])).length; if (out >= b.data.copies) throw fail(409, 'No copies available');
    Object.assign(c.data, { borrowedAt: today(), due: addDays(today(), 14) }); c.status = 1; },
    async status(c) { if (c.data.kind === 'loan' && c.status === 2) { const late = Math.max(0, Math.round((Date.parse(today()) - Date.parse(c.data.due)) / 864e5)); Object.assign(c.data, { returnedAt: today(), fine: late * 100 }); } } },
  hosp: { async status(c) {
    if (c.data.kind !== 'patient') return;
    if (c.status === 1) { const bed = c.data.bed; if (!bed) throw fail(409, 'Assign a bed before admission'); await lock(c.q, 'bed:' + c.tenant.id);
      if (!(await find(c.q, c, `data->>'kind'='bed' and data->>'number'=$3`, [bed])).length) throw fail(422, 'Unknown bed');
      if ((await find(c.q, c, `data->>'kind'='patient' and status=1 and data->>'bed'=$3 and id<>$4`, [bed, c.rec.id])).length) throw fail(409, 'Bed is occupied'); }
    if (c.status === 2) { c.data.lastBed = c.data.bed ?? undefined; c.data.bed = null; } } },
  fin: { async create(c) {
    if (c.data.kind === 'invoice') { c.data.total = c.data.lines.reduce((s, l) => s + l.qty * l.unit, 0); c.status = 0; return; }
    const d = c.data.lines.reduce((s, l) => s + l.debit, 0), k = c.data.lines.reduce((s, l) => s + l.credit, 0); if (!d || d !== k) throw fail(400, `Journal must balance (debit ${d} vs credit ${k})`); },
    async status(c) { if (c.data.kind === 'invoice' && c.status === 2 && !has(c.user, 'fin:approve')) throw fail(403, 'Only an approver or a payment can mark an invoice paid'); } },
  lms: { async create(c) { if (c.data.kind === 'enrollment' && (await find(c.q, c, `data->>'kind'='enrollment' and data->>'course'=$3 and data->>'student'=$4`, [c.data.course, c.data.student])).length) throw fail(409, 'Already enrolled'); } },
  evt: { async create(c) {
    if (c.data.kind !== 'ticket') return; await lock(c.q, 'evt:' + c.data.event);
    const ev = (await c.q(`select * from records where id::text=$1 and tenant_id=$2 and module='evt' and data->>'kind'='event'`, [c.data.event, c.tenant.id])).rows[0]; if (!ev) throw fail(422, 'Unknown event');
    if ((await find(c.q, c, `data->>'kind'='ticket' and data->>'event'=$3`, [c.data.event])).length >= ev.data.capacity) throw fail(409, 'Event is sold out'); } },
  help: { async create(c) { c.data.slaDue = new Date(Date.now() + { urgent: 4, normal: 24, low: 72 }[c.data.priority] * 36e5).toISOString(); } },
};
export const ops = {
  async availability(tid, from, to) {
    z.object({ from: date, to: date }).parse({ from, to });
    const rooms = (await query(`select data from records where tenant_id=$1 and module='hotel' and data->>'kind'='room'`, [tid])).rows;
    const busy = new Set((await query(`select data->>'room' r from records where tenant_id=$1 and module='hotel' and data->>'kind'='reservation' and status<2 and data->>'checkIn'<$3 and data->>'checkOut'>$2`, [tid, from, to])).rows.map(x => x.r));
    return rooms.filter(r => !busy.has(r.data.number)).map(r => r.data);
  },
  adjust: (tx, tid, sku, delta) => tx(async ({ query: q }) => { const r = await adjustStock(q, tid, sku, z.number().int().parse(delta)); return { sku, qty: r.qty }; }),
  dispense: (tx, tid, batchId, qty, user) => tx(async ({ query: q }) => {
    const b = (await q(`select * from records where id::text=$1 and tenant_id=$2 and module='pharm' for update`, [batchId, tid])).rows[0]; if (!b) throw fail(404, 'Batch not found');
    if (b.data.expiry < today()) throw fail(409, 'Batch expired'); if (!Number.isInteger(qty) || qty < 1 || qty > b.data.qty) throw fail(409, 'Insufficient quantity');
    const left = b.data.qty - qty; await q(`update records set data=jsonb_set(data,'{qty}',to_jsonb($1::int)), status=$2, updated_at=now() where id=$3`, [left, left <= 10 ? 1 : b.status, b.id]);
    await q('insert into audit(tenant_id,actor,action,module,target,meta) values ($1,$2,$3,$4,$5,$6)', [tid, user.sub, 'dispense', 'pharm', b.id, JSON.stringify({ qty })]); return { left }; }),
};
import make from './domain2.js';
const more = make({ has, z, fail, find, lock, adjustStock, today, addDays, date, int, kind });
Object.assign(schemas, more.schemas); Object.assign(hooks, more.hooks);
import extend from './domain3.js';
extend({ hooks, schemas, z, fail, find, lock, adjustStock, today, addDays, date, int, kind, has, isAdmin });
import wave2 from './domain4.js';
wave2({ hooks, schemas, ops, z, fail, today, addDays, date, int, kind, has, isAdmin, adjustStock });
export { notify };
