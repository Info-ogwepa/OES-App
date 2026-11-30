// Production-depth wave 1: Hotel (rate plans, folio, housekeeping, check-in/out rules), Supermarket POS (shifts, discounts, returns, receipts)
// and Accounting (chart of accounts, period close, auto-posting, financial reports). Replaces the first-generation hotel/pos/fin rules.
export default function extend({ hooks, schemas, z, fail, find, lock, adjustStock, today, addDays, date, int, kind, has, isAdmin }) {
  const L = (o) => o.passthrough();
  const TAX = () => Number(process.env.TAX_RATE || 0.075), HTAX = () => Number(process.env.HOTEL_TAX_RATE || 0);
  const one = async (q, c, where, params, lockRows = false) => (await find(q, c, where, params, lockRows))[0];
  const hdr = (rows, k) => rows.filter(r => r.data.kind === k);
  // ---------------- schemas ----------------
  schemas.hotel = z.discriminatedUnion('kind', [
    L(kind('room', { number: z.string().min(1), type: z.string().default('standard'), rate: int.positive(), housekeeping: z.enum(['clean', 'dirty', 'inspected']).default('clean') })),
    L(kind('reservation', { room: z.string(), guest: z.string(), checkIn: date, checkOut: date })),
    L(kind('rateplan', { roomType: z.string(), from: date, to: date, rate: int.positive() })),
    L(kind('charge', { reservation: z.string(), description: z.string().min(1), qty: int.positive().default(1), amount: int.min(0) }))]);
  const line = z.object({ sku: z.string(), qty: int.positive() });
  schemas.pos = z.union([
    L(z.object({ lines: z.array(line).min(1), shiftId: z.string().optional(), discount: z.object({ type: z.enum(['pct', 'amount']), value: int.min(0) }).optional() })),
    L(kind('shift', { cashier: z.string(), openingFloat: int.min(0).default(0), counted: int.min(0).optional() })),
    L(kind('return', { sale: z.string(), lines: z.array(line).min(1), reason: z.string().default(''), shiftId: z.string().optional() }))]);
  schemas.fin = z.discriminatedUnion('kind', [
    L(kind('invoice', { client: z.string(), lines: z.array(z.object({ desc: z.string(), qty: int.positive(), unit: int.min(0) })).min(1) })),
    L(kind('journal', { date: date.default(() => today()), memo: z.string().optional(), lines: z.array(z.object({ account: z.string(), debit: int.min(0).default(0), credit: int.min(0).default(0) })).min(2) })),
    L(kind('account', { code: z.string().regex(/^[0-9A-Za-z.-]{1,12}$/), name: z.string().min(1), type: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']) })),
    L(kind('period', { month: z.string().regex(/^\d{4}-\d{2}$/) }))]);
  // ---------------- helpers ----------------
  const roomOf = (q, c, number) => one(q, c, `data->>'kind'='room' and data->>'number'=$3`, [number], true);
  const setData = (q, id, patch) => q(`update records set data=data||$1::jsonb, updated_at=now() where id=$2`, [JSON.stringify(patch), id]);
  async function autoPost(c, title, lines, source) { // posts a balanced journal if the tenant has a chart with the needed accounts
    const codes = new Set((await q2(c, `data->>'kind'='account'`)).map(a => a.data.code)); if (!lines.every(l => codes.has(l.account))) return;
    await c.q(`insert into records(id,tenant_id,module,title,status,data) values (gen_random_uuid(),$1,'fin',$2,0,$3)`, [c.tenant.id, 'Auto-post: ' + title, JSON.stringify({ kind: 'journal', date: today(), memo: 'auto', source, lines: lines.map(l => ({ account: l.account, debit: l.debit || 0, credit: l.credit || 0 })) })]);
  }
  const q2 = async (c, where, params = []) => (await c.q(`select * from records where tenant_id=$1 and module='fin' and ${where}`, [c.tenant.id, ...params])).rows;
  // ---------------- HOTEL ----------------
  hooks.hotel = {
    async create(c) {
      const d = c.data;
      if (d.kind !== 'reservation' && c.user.ownOnly) throw fail(403, 'Forbidden');
      if (d.kind === 'room' && (await find(c.q, c, `data->>'kind'='room' and data->>'number'=$3`, [d.number])).length) throw fail(409, 'Room number exists');
      if (d.kind === 'rateplan' && d.to < d.from) throw fail(400, 'to must not be before from');
      if (d.kind === 'reservation') {
        await lock(c.q, 'hotel:' + c.tenant.id); const nights = Math.round((Date.parse(d.checkOut) - Date.parse(d.checkIn)) / 864e5); if (nights < 1) throw fail(400, 'checkOut must be after checkIn');
        const rm = await roomOf(c.q, c, d.room); if (!rm) throw fail(422, 'Unknown room');
        if ((await find(c.q, c, `data->>'kind'='reservation' and data->>'room'=$3 and status<2 and data->>'checkIn'<$5 and data->>'checkOut'>$4`, [d.room, d.checkIn, d.checkOut])).length) throw fail(409, 'Room is not available for those dates');
        const plans = hdr(await find(c.q, c, `data->>'kind'='rateplan' and data->>'roomType'=$3`, [rm.data.type]), 'rateplan'); let roomTotal = 0;
        for (let i = 0; i < nights; i++) { const day = addDays(d.checkIn, i), p = plans.filter(x => x.data.from <= day && x.data.to >= day).sort((a, b) => b.data.rate - a.data.rate)[0]; roomTotal += p ? p.data.rate : rm.data.rate; }
        const tax = Math.round(roomTotal * HTAX()); Object.assign(d, { nights, rate: rm.data.rate, roomTotal, charges: 0, tax, total: roomTotal + tax }); c.status = 0;
      }
      if (d.kind === 'charge') {
        const r = await one(c.q, c, `data->>'kind'='reservation' and id::text=$3`, [d.reservation], true); if (!r) throw fail(422, 'Unknown reservation'); if (r.status !== 1) throw fail(409, 'Charges can only be added while the guest is checked in'); if (r.data.paid) throw fail(409, 'Folio already settled');
        d.line = d.qty * d.amount; const charges = (r.data.charges || 0) + d.line, tax = Math.round((r.data.roomTotal + charges) * HTAX()); await setData(c.q, r.id, { charges, tax, total: r.data.roomTotal + charges + tax }); c.status = 0;
      }
    },
    async status(c) {
      const d = c.data; if (d.kind !== 'reservation') return;
      if (c.status === 1) {
        if (d.checkIn > today() && !isAdmin(c.user)) throw fail(409, `Too early: check-in opens on ${d.checkIn}`);
        const rm = await roomOf(c.q, c, d.room); if (rm && rm.data.housekeeping === 'dirty') throw fail(409, `Room ${d.room} is dirty - housekeeping must clean it first`);
        if ((await find(c.q, c, `data->>'kind'='reservation' and data->>'room'=$3 and status=1 and id<>$4`, [d.room, c.rec.id])).length) throw fail(409, 'Room is still occupied');
      }
      if (c.status === 2) {
        if (!c.rec.data.paid && d.total > 0 && !isAdmin(c.user)) throw fail(409, 'Settle the folio before check-out');
        const rm = await roomOf(c.q, c, d.room); if (rm) await setData(c.q, rm.id, { housekeeping: 'dirty' }); d.checkedOutAt = new Date().toISOString();
      }
    },
  };
  // ---------------- POS ----------------
  hooks.pos = {
    async create(c) {
      const d = c.data;
      if (d.kind === 'shift') { if (c.user.ownOnly) throw fail(403, 'Forbidden'); if ((await find(c.q, c, `data->>'kind'='shift' and status=0 and data->>'cashier'=$3`, [d.cashier])).length) throw fail(409, 'This cashier already has an open shift'); c.status = 0; return; }
      if (d.kind === 'return') {
        if (!has(c.user, 'pos:refund')) throw fail(403, 'Refunds need the pos:refund permission');
        const sale = await one(c.q, c, `data->>'kind' is null and id::text=$3`, [d.sale], true); if (!sale) throw fail(422, 'Unknown sale'); if (!sale.data.paid) throw fail(409, 'Only paid sales can be returned');
        const prev = await find(c.q, c, `data->>'kind'='return' and data->>'sale'=$3`, [d.sale]); let refund = 0; const ratio = sale.data.gross ? 1 - (sale.data.discountAmount || 0) / sale.data.gross : 1;
        for (const l of d.lines) { const sold = sale.data.lines.filter(x => x.sku === l.sku).reduce((s, x) => s + x.qty, 0), back = prev.flatMap(p => p.data.lines).filter(x => x.sku === l.sku).reduce((s, x) => s + x.qty, 0);
          if (!sold) throw fail(422, `${l.sku} was not on that sale`); if (back + l.qty > sold) throw fail(409, `Cannot return more ${l.sku} than was sold (${sold - back} left)`);
          const price = sale.data.lines.find(x => x.sku === l.sku).price; refund += Math.round(price * l.qty * ratio * (1 + TAX())); await adjustStock(c.q, c.tenant.id, l.sku, l.qty); }
        d.refund = refund; c.status = 0; return;
      }
      if (d.shiftId && !(await one(c.q, c, `data->>'kind'='shift' and status=0 and id::text=$3`, [d.shiftId]))) throw fail(409, 'Shift is not open');
      let gross = 0; const lines = [];
      for (const l of d.lines) { const { item, qty } = await adjustStock(c.q, c.tenant.id, l.sku, -l.qty); gross += item.price * l.qty; lines.push({ ...l, price: item.price }); if (qty <= item.reorderAt) await c.notify({ title: `Low stock: ${l.sku}`, body: `${qty} left (reorder at ${item.reorderAt})` }); }
      let disc = 0; if (d.discount && d.discount.value > 0) { if (!has(c.user, 'pos:discount')) throw fail(403, 'Discounts need the pos:discount permission'); disc = d.discount.type === 'pct' ? Math.round(gross * Math.min(d.discount.value, 100) / 100) : Math.min(d.discount.value, gross); }
      const subtotal = gross - disc, tax = Math.round(subtotal * TAX()); Object.assign(d, { lines, gross, discountAmount: disc, subtotal, tax, total: subtotal + tax }); c.status = 0;
    },
    async status(c) {
      const d = c.data;
      if (d.kind === 'shift') { if (c.status === 1) { if (d.counted == null) throw fail(400, 'Enter the counted cash (data.counted) to close the shift');
        const cash = Number((await c.q(`select coalesce(sum(p.amount_minor),0)::bigint s from payments p join records r on r.id=p.record_id where r.tenant_id=$1 and r.module='pos' and r.data->>'shiftId'=$2 and p.provider='cash' and p.status='success'`, [c.tenant.id, c.rec.id])).rows[0].s);
        const refunds = Number((await c.q(`select coalesce(sum((data->>'refund')::bigint),0)::bigint s from records where tenant_id=$1 and module='pos' and data->>'kind'='return' and data->>'shiftId'=$2`, [c.tenant.id, c.rec.id])).rows[0].s);
        const expected = d.openingFloat + cash - refunds; Object.assign(d, { cashSales: cash, refunds, expected, variance: d.counted - expected, closedAt: new Date().toISOString() }); } return; }
      if (d.kind === 'return') return; if (c.status === 1 && !c.rec.data.paid) throw fail(409, 'Use a payment to mark a sale as paid');
    },
    async paid(c) { // receipt number + optional ledger posting
      if (c.rec.data.kind) return; await lock(c.q, 'receipt:' + c.tenant.id);
      const n = Number((await c.q(`select count(*)::int n from records where tenant_id=$1 and module='pos' and data ? 'receiptNo'`, [c.tenant.id])).rows[0].n) + 1; await setData(c.q, c.rec.id, { receiptNo: 'R' + String(n).padStart(6, '0') });
      const t = c.rec.data.total, tax = c.rec.data.tax || 0; await autoPost(c, c.rec.title, [{ account: '1000', debit: t }, ...(tax ? [{ account: '4000', credit: t - tax }, { account: '2100', credit: tax }] : [{ account: '4000', credit: t }])].filter(l => (l.debit || l.credit) > 0), { module: 'pos', id: c.rec.id });
    },
  };
  // ---------------- ACCOUNTING ----------------
  const chartExists = async (c) => (await q2(c, `data->>'kind'='account'`));
  hooks.fin = {
    async create(c) {
      const d = c.data;
      if (d.kind === 'invoice') { d.total = d.lines.reduce((s, l) => s + l.qty * l.unit, 0); c.status = 0; return; }
      if (d.kind === 'account' || d.kind === 'period') { if (!has(c.user, 'fin:approve')) throw fail(403, 'This needs the fin:approve permission');
        if (d.kind === 'account' && (await q2(c, `data->>'kind'='account' and data->>'code'=$2`, [d.code])).length) throw fail(409, 'Account code exists');
        if (d.kind === 'period' && (await q2(c, `data->>'kind'='period' and data->>'month'=$2`, [d.month])).length) throw fail(409, 'Period already closed'); return; }
      const dr = d.lines.reduce((s, l) => s + l.debit, 0), cr = d.lines.reduce((s, l) => s + l.credit, 0); if (!dr || dr !== cr) throw fail(400, `Journal must balance (debit ${dr} vs credit ${cr})`);
      if (d.lines.some(l => l.debit && l.credit)) throw fail(400, 'A line cannot have both debit and credit');
      const chart = await chartExists(c); if (chart.length) { const codes = new Set(chart.map(a => a.data.code)); const bad = d.lines.find(l => !codes.has(l.account)); if (bad) throw fail(409, `Unknown account ${bad.account}`); }
      if ((await q2(c, `data->>'kind'='period' and data->>'month'=$2`, [d.date.slice(0, 7)])).length) throw fail(409, `Period ${d.date.slice(0, 7)} is closed`);
    },
    async status(c) { if (c.data.kind === 'invoice' && c.status === 2 && !has(c.user, 'fin:approve')) throw fail(403, 'Only an approver or a payment can mark an invoice paid'); },
    async paid(c) { if (c.rec.data.kind === 'invoice') await autoPost(c, c.rec.title, [{ account: '1000', debit: c.rec.data.total }, { account: '4000', credit: c.rec.data.total }], { module: 'fin', id: c.rec.id }); },
  };
}
