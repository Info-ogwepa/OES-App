// Financial reports from posted journals, and POS receipts.
import { query } from './db.js';
const fail = (status, message) => Object.assign(new Error(message), { status });
export async function financeReport(tid, name, { from, to } = {}) {
  const rows = (await query(`select data from records where tenant_id=$1 and module='fin' and data->>'kind'='journal' order by created_at`, [tid])).rows.map(r => r.data);
  const chart = Object.fromEntries((await query(`select data from records where tenant_id=$1 and module='fin' and data->>'kind'='account'`, [tid])).rows.map(r => [r.data.code, r.data]));
  const acc = {}; for (const j of rows) { if ((from && j.date < from) || (to && j.date > to)) continue; for (const l of j.lines) { const a = (acc[l.account] ||= { code: l.account, name: chart[l.account]?.name || l.account, type: chart[l.account]?.type || 'unclassified', debit: 0, credit: 0 }); a.debit += l.debit || 0; a.credit += l.credit || 0; } }
  const list = Object.values(acc).sort((a, b) => a.code.localeCompare(b.code)).map(a => ({ ...a, balance: a.debit - a.credit })), sum = (t, f) => list.filter(a => t.includes(a.type)).reduce((s, a) => s + f(a), 0);
  if (name === 'trial-balance') { const debit = list.reduce((s, a) => s + a.debit, 0), credit = list.reduce((s, a) => s + a.credit, 0); return { rows: list, totals: { debit, credit, balanced: debit === credit } }; }
  const revenue = sum(['revenue'], a => -a.balance), expenses = sum(['expense'], a => a.balance);
  if (name === 'income-statement') return { revenue: list.filter(a => a.type === 'revenue').map(a => ({ ...a, amount: -a.balance })), expenses: list.filter(a => a.type === 'expense').map(a => ({ ...a, amount: a.balance })), totals: { revenue, expenses, netIncome: revenue - expenses } };
  if (name === 'balance-sheet') { const assets = sum(['asset'], a => a.balance), liabilities = sum(['liability'], a => -a.balance), equity = sum(['equity'], a => -a.balance), net = revenue - expenses;
    return { assets: list.filter(a => a.type === 'asset'), liabilities: list.filter(a => a.type === 'liability'), equity: list.filter(a => a.type === 'equity'), totals: { assets, liabilities, equity, currentEarnings: net, balanced: assets === liabilities + equity + net } }; }
  throw fail(404, 'Unknown report');
}
export async function receipt(tid, sale) {
  if (sale.data.kind) throw fail(422, 'Not a sale'); const pay = (await query(`select provider, amount_minor::bigint amount, settled_at at from payments where tenant_id=$1 and record_id=$2 and status='success' order by settled_at`, [tid, sale.id])).rows;
  return { receiptNo: sale.data.receiptNo || null, date: sale.created_at, title: sale.title, lines: sale.data.lines.map(l => ({ ...l, lineTotal: l.qty * l.price })), gross: sale.data.gross ?? sale.data.subtotal, discount: sale.data.discountAmount || 0, subtotal: sale.data.subtotal, tax: sale.data.tax, total: sale.data.total, paid: !!sale.data.paid, payments: pay.map(p => ({ provider: p.provider, amount: Number(p.amount), at: p.at })) };
}
