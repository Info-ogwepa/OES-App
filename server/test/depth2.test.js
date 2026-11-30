process.env.BCRYPT_ROUNDS = '4'; process.env.AUTH_RATE_LIMIT = '1000';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { init, close } from '../src/db.js';
import { createApp } from '../src/index.js';
let base, server;
const call = async (p, { method = 'GET', token, body } = {}) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) }); const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; } return { status: r.status, json }; };
const reg = async (tenant, email) => (await call('/api/v1/auth/register', { method: 'POST', body: { tenant, email, password: 'password123' } })).json;
const staffOf = async (tenant, adminToken, email = 'staff@x.io') => { await call('/api/v1/users', { method: 'POST', token: adminToken, body: { email, password: 'password123', name: 'Staff', role: 'staff' } }); return (await call('/api/v1/auth/login', { method: 'POST', body: { tenant, email, password: 'password123' } })).json.token; };
const mk = (mod, token, title, data, status) => call(`/api/v1/${mod}/records`, { method: 'POST', token, body: { title, data, status } });
const patch = (mod, id, token, body) => call(`/api/v1/${mod}/records/${id}`, { method: 'PATCH', token, body });
const get = async (mod, id, token) => (await call(`/api/v1/${mod}/records/${id}`, { token })).json;
const payCash = (mod, id, token) => call(`/api/v1/${mod}/records/${id}/pay-cash`, { method: 'POST', token });
test.before(async () => { await init(); server = http.createServer(createApp()); await new Promise(r => server.listen(0, r)); base = 'http://localhost:' + server.address().port; });
test.after(async () => { server.closeAllConnections?.(); server.close(); await close(); });

test('hotel: seasonal rate plans, folio charges, housekeeping, check-in/out rules', async () => {
  const a = await reg('inn', 'a@inn.io'), s = await staffOf('inn', a.token); process.env.HOTEL_TAX_RATE = '0.1';
  await mk('hotel', a.token, 'Room 101', { kind: 'room', number: '101', type: 'deluxe', rate: 10000 }); await mk('hotel', a.token, 'Room 102', { kind: 'room', number: '102', type: 'deluxe', rate: 10000 });
  assert.equal((await mk('hotel', a.token, 'Dup', { kind: 'room', number: '101', rate: 1 })).status, 409);
  await mk('hotel', a.token, 'Xmas', { kind: 'rateplan', roomType: 'deluxe', from: '2030-12-24', to: '2030-12-26', rate: 20000 });
  const r1 = (await mk('hotel', a.token, 'Stay', { kind: 'reservation', room: '101', guest: 'Zara', checkIn: '2030-12-23', checkOut: '2030-12-27' })).json;
  assert.equal(r1.data.roomTotal, 70000, '1 normal night + 3 seasonal nights'); assert.equal(r1.data.tax, 7000); assert.equal(r1.data.total, 77000);
  assert.equal((await patch('hotel', r1.id, s, { status: 1 })).status, 409, 'staff cannot check in before the arrival date'); assert.equal((await mk('hotel', a.token, 'Late charge', { kind: 'charge', reservation: r1.id, description: 'Minibar', amount: 500 })).status, 409, 'not checked in yet');
  assert.equal((await patch('hotel', r1.id, a.token, { status: 1 })).status, 200, 'admin override');
  assert.equal((await mk('hotel', a.token, 'Minibar', { kind: 'charge', reservation: r1.id, description: 'Minibar', qty: 2, amount: 1500 })).status, 201); const f = await get('hotel', r1.id, a.token); assert.equal(f.data.charges, 3000); assert.equal(f.data.total, Math.round(73000 * 1.1));
  assert.equal((await patch('hotel', r1.id, s, { status: 2 })).status, 409, 'must settle before checkout'); assert.equal((await payCash('hotel', r1.id, s)).json.paid, true);
  assert.equal((await mk('hotel', a.token, 'After pay', { kind: 'charge', reservation: r1.id, description: 'x', amount: 1 })).status, 409, 'folio settled');
  assert.equal((await patch('hotel', r1.id, s, { status: 2 })).status, 200);
  const room = (await call('/api/v1/hotel/records?kind=room', { token: a.token })).json.items.find(x => x.data.number === '101'); assert.equal(room.data.housekeeping, 'dirty');
  const r2 = (await mk('hotel', a.token, 'Next', { kind: 'reservation', room: '101', guest: 'Bola', checkIn: '2030-12-27', checkOut: '2030-12-28' })).json; assert.equal((await patch('hotel', r2.id, a.token, { status: 1 })).status, 409, 'dirty room');
  assert.equal((await patch('hotel', room.id, s, { data: { housekeeping: 'clean' } })).status, 200); assert.equal((await patch('hotel', r2.id, a.token, { status: 1 })).status, 200); delete process.env.HOTEL_TAX_RATE;
});

test('POS: shifts, discounts (permissioned), receipts, returns with restock and cash-up', async () => {
  const a = await reg('mart', 'a@mart.io'), s = await staffOf('mart', a.token); await mk('inv', a.token, 'Rice', { sku: 'RICE', qty: 20, reorderAt: 2, price: 10000 });
  const sh = (await mk('pos', s, 'Shift Tola', { kind: 'shift', cashier: 'Tola', openingFloat: 10000 })).json; assert.equal((await mk('pos', s, 'Shift again', { kind: 'shift', cashier: 'Tola', openingFloat: 0 })).status, 409);
  const sale = { lines: [{ sku: 'RICE', qty: 2 }], shiftId: sh.id }; assert.equal((await mk('pos', s, 'Sale', { ...sale, discount: { type: 'pct', value: 10 } })).status, 403, 'staff cannot discount');
  assert.equal((await mk('pos', s, 'Bad shift', { lines: [{ sku: 'RICE', qty: 1 }], shiftId: '00000000-0000-0000-0000-000000000000' })).status, 409);
  const s1 = (await mk('pos', a.token, 'Sale 1', { ...sale, discount: { type: 'pct', value: 10 } })).json; assert.deepEqual([s1.data.gross, s1.data.discountAmount, s1.data.subtotal, s1.data.tax, s1.data.total], [20000, 2000, 18000, 1350, 19350]);
  assert.equal((await payCash('pos', s1.id, s)).json.paid, true); const rc = (await call(`/api/v1/pos/records/${s1.id}/receipt`, { token: s })).json; assert.equal(rc.receiptNo, 'R000001'); assert.equal(rc.total, 19350); assert.equal(rc.payments[0].provider, 'cash'); assert.equal(rc.discount, 2000);
  const s2 = (await mk('pos', s, 'Sale 2', { lines: [{ sku: 'RICE', qty: 1 }] })).json; await payCash('pos', s2.id, s); assert.equal((await call(`/api/v1/pos/records/${s2.id}/receipt`, { token: s })).json.receiptNo, 'R000002');
  assert.equal((await mk('pos', s, 'Return', { kind: 'return', sale: s1.id, lines: [{ sku: 'RICE', qty: 1 }] })).status, 403, 'staff cannot refund');
  const unpaid = (await mk('pos', a.token, 'Unpaid', { lines: [{ sku: 'RICE', qty: 1 }] })).json; assert.equal((await mk('pos', a.token, 'R', { kind: 'return', sale: unpaid.id, lines: [{ sku: 'RICE', qty: 1 }] })).status, 409, 'unpaid sale');
  assert.equal((await mk('pos', a.token, 'R', { kind: 'return', sale: s1.id, lines: [{ sku: 'RICE', qty: 3 }] })).status, 409, 'cannot return more than sold');
  const ret = (await mk('pos', a.token, 'Return 1', { kind: 'return', sale: s1.id, lines: [{ sku: 'RICE', qty: 1 }], shiftId: sh.id })).json; assert.equal(ret.data.refund, 9675);
  assert.equal((await mk('pos', a.token, 'R2', { kind: 'return', sale: s1.id, lines: [{ sku: 'RICE', qty: 2 }] })).status, 409, 'only 1 left to return');
  const stock = (await call('/api/v1/inv/records', { token: a.token })).json.items.find(i => i.data.sku === 'RICE').data.qty; assert.equal(stock, 20 - 2 - 1 - 1 + 1, 'returned item restocked (sale1 2, sale2 1, unpaid 1, return +1)');
  assert.equal((await patch('pos', sh.id, s, { status: 1 })).status, 400, 'counted cash required');
  const closed = await patch('pos', sh.id, s, { status: 1, data: { counted: 19675 } }); assert.equal(closed.status, 200); assert.deepEqual([closed.json.data.expected, closed.json.data.variance, closed.json.data.cashSales, closed.json.data.refunds], [19675, 0, 19350, 9675]);
});

test('accounting: chart of accounts, period close, auto-posting, reports; free-form journals stay compatible without a chart', async () => {
  const a = await reg('books', 'a@b.io'), s = await staffOf('books', a.token);
  assert.equal((await mk('fin', a.token, 'J0', { kind: 'journal', lines: [{ account: 'anything', debit: 5 }, { account: 'else', credit: 5 }] })).status, 201, 'no chart yet: free-form accounts still accepted (v1 compatibility)');
  assert.equal((await mk('fin', s, 'Cash', { kind: 'account', code: '1000', name: 'Cash', type: 'asset' })).status, 403, 'chart needs fin:approve');
  for (const [code, name, type] of [['1000', 'Cash', 'asset'], ['2100', 'Sales tax', 'liability'], ['3000', 'Capital', 'equity'], ['4000', 'Revenue', 'revenue'], ['5000', 'Rent', 'expense']]) assert.equal((await mk('fin', a.token, name, { kind: 'account', code, name, type })).status, 201);
  assert.equal((await mk('fin', a.token, 'dup', { kind: 'account', code: '1000', name: 'x', type: 'asset' })).status, 409);
  const J = (lines, date, title = 'J') => mk('fin', s, title, { kind: 'journal', date, lines }); assert.equal((await J([{ account: '9999', debit: 1 }, { account: '1000', credit: 1 }], '2031-01-10')).status, 409, 'unknown account');
  assert.equal((await J([{ account: '1000', debit: 100, credit: 100 }, { account: '4000', credit: 0 }], '2031-01-10')).status, 400);
  assert.equal((await J([{ account: '1000', debit: 100000 }, { account: '3000', credit: 100000 }], '2031-01-02', 'Capital in')).status, 201); assert.equal((await J([{ account: '5000', debit: 30000 }, { account: '1000', credit: 30000 }], '2031-01-05', 'Rent')).status, 201);
  const inv = (await mk('fin', a.token, 'INV-1', { kind: 'invoice', client: 'Zed', lines: [{ desc: 'Work', qty: 1, unit: 80000 }] })).json; await payCash('fin', inv.id, s);
  const auto = (await call('/api/v1/fin/records?kind=journal', { token: a.token })).json.items.find(j => /Auto-post: INV-1/.test(j.title)); assert.ok(auto, 'paid invoice posted to the ledger'); assert.deepEqual(auto.data.lines, [{ account: '1000', debit: 80000, credit: 0 }, { account: '4000', debit: 0, credit: 80000 }]);
  const tb = (await call('/api/v1/fin/reports/trial-balance', { token: s })).json; assert.equal(tb.totals.balanced, true); assert.equal(tb.rows.find(r => r.code === '1000').balance, 100000 - 30000 + 80000);
  assert.equal((await call('/api/v1/fin/reports/trial-balance?from=2031-01-01&to=2031-01-31', { token: s })).json.rows.find(r => r.code === '1000').balance, 70000, 'date range filter');
  const is = (await call('/api/v1/fin/reports/income-statement', { token: s })).json; assert.deepEqual([is.totals.revenue, is.totals.expenses, is.totals.netIncome], [80000, 30000, 50000]);
  const bs = (await call('/api/v1/fin/reports/balance-sheet', { token: s })).json; assert.equal(bs.totals.assets, 150000); assert.equal(bs.totals.balanced, true); assert.equal((await call('/api/v1/fin/reports/nope', { token: s })).status, 404);
  assert.equal((await mk('fin', s, 'Close', { kind: 'period', month: '2031-02' })).status, 403); assert.equal((await mk('fin', a.token, 'Close', { kind: 'period', month: '2031-02' })).status, 201);
  assert.equal((await J([{ account: '5000', debit: 5 }, { account: '1000', credit: 5 }], '2031-02-14')).status, 409, 'closed period'); assert.equal((await J([{ account: '5000', debit: 5 }, { account: '1000', credit: 5 }], '2031-03-01')).status, 201);
  // POS sales post automatically when the chart has the accounts
  await mk('inv', a.token, 'Pen', { sku: 'PEN', qty: 5, price: 1000 }); const sale = (await mk('pos', a.token, 'Pen sale', { lines: [{ sku: 'PEN', qty: 1 }] })).json; await payCash('pos', sale.id, a.token);
  const posted = (await call('/api/v1/fin/records?kind=journal', { token: a.token })).json.items.find(j => /Auto-post: Pen sale/.test(j.title)); assert.deepEqual(posted.data.lines.map(l => [l.account, l.debit, l.credit]), [['1000', 1075, 0], ['4000', 0, 1000], ['2100', 0, 75]]);
  assert.equal((await call('/api/v1/fin/reports/trial-balance', { token: a.token })).json.totals.balanced, true);
});
