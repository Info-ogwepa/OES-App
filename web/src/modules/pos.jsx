import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import { formatMoney, formatNumber } from './formatters.js';

export const fields = {
  sale: ['sku', 'qty', 'discountType', 'discountValue', 'shiftId'],
  shift: ['cashier', 'openingFloat', 'counted'],
  return: ['sale', 'sku', 'qty', 'reason', 'shiftId'],
};

const definition = {
  id: 'pos', name: 'Supermarket', summary: 'Sales, inventory availability, cashier shifts and returns.',
  pages: [['Overview', ''], ['Sales', ''], ['Shifts', 'shift'], ['Returns', 'return']],
  actions: [],
};

function RetailOperations({ state, can }) {
  const data = state.posOverview;
  if (!data) return <section className="card crm-board"><div className="skel" /><div className="skel" /></section>;
  const number = value => formatNumber(value, state.org);
  const metrics = [
    ['Today’s sales', data.todaySales, `${number(data.paidSales)} settled transactions`],
    ['Revenue today', formatMoney(data.todayRevenue, state.org), 'Paid sales · configured currency'],
    ['Products', data.products == null ? '—' : number(data.products), data.lowStock == null ? 'Inventory access required' : `${number(data.lowStock)} need replenishment`],
    ['Open shifts', data.openShifts, 'Cashier sessions to reconcile'],
    ['Returns', data.returns, 'Recorded refund transactions'],
  ];
  return (
    <section className="card crm-board" aria-label="Retail operations workbench">
      <div className="crm-board-head"><div><h3>Retail operations</h3><span className="note">Live sales, inventory alerts and cashier shifts</span></div><button className="chip" data-module-refresh="1">↻ Refresh</button></div>
      <div className="crm-kpis">{metrics.map(([label, value, note]) => <div className="crm-kpi" key={label}><span>{label}</span><strong>{value}</strong><small>{note}</small></div>)}</div>
      <div className="chips"><button className="chip" data-module-action="checkout">🛒 Start checkout</button><button className="chip" data-module-action="shifts">＋ Open shift</button><button className="chip" data-module-action="close shift">✓ Close shift</button>{can('pos:refund') && <button className="chip" data-module-action="returns">↩ Process return</button>}</div>
    </section>
  );
}

export default function PosPage({ module, state, can }) {
  return <ModuleWorkspace definition={definition} module={module} state={state} can={can} dashboard={<RetailOperations state={state} can={can} />} />;
}
