import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import { formatMoney, formatNumber } from './formatters.js';

export const fields = {
  author: ['bio', 'nationality'],
  book: ['isbn', 'copies', 'authors', 'genre', 'description', 'rating'],
  loan: ['isbn', 'member'],
  member: ['memberId', 'maxLoans'],
  hold: ['isbn', 'member'],
  fine: ['member', 'amount'],
};

const definition = {
  id: 'lib', name: 'Library', summary: 'Catalogue, circulation, member accounts and overdue follow-up.',
  pages: [['Overview', ''], ['Authors', 'author'], ['Catalogue', 'book'], ['Members', 'member'], ['Loans', 'loan'], ['Holds', 'hold'], ['Fines', 'fine']],
  actions: [],
};

function Circulation({ state }) {
  const data = state.libOverview;
  if (!data) return <section className="card crm-board"><div className="skel" /><div className="skel" /></section>;
  const number = value => formatNumber(value, state.org);
  const metrics = [
    ['Titles', data.titles, `${number(data.copies)} total copies`], ['Members', data.members, 'Registered borrowers'],
    ['Active loans', data.activeLoans, 'Currently checked out'], ['Overdue', data.overdueCount, 'Needs return follow-up'],
    ['Holds', data.holds, 'Requests on catalogue items'], ['Unpaid fines', formatMoney(data.unpaidFines, state.org), 'Outstanding amount'],
  ];
  return (
    <section className="card crm-board" aria-label="Library circulation workbench">
      <div className="crm-board-head"><div><h3>Library circulation</h3><span className="note">Catalogue availability, loans, holds and overdue follow-up</span></div><button className="chip" data-module-refresh="1">↻ Refresh</button></div>
      <div className="crm-kpis">{metrics.map(([label, value, note]) => <div className="crm-kpi" key={label}><span>{label}</span><strong>{typeof value === 'number' ? number(value) : value}</strong><small>{note}</small></div>)}</div>
      <div className="chips"><button className="chip" data-module-action="borrow book">＋ Check out a book</button><button className="chip" data-module-action="return book">↩ Check in a book</button><button className="chip" data-module-action="renew loan">↻ Renew a loan</button><button className="chip" data-module-action="overdue report">⚠ Overdue report</button></div>
      {data.overdue.length ? <><div className="crm-board-head" style={{ marginTop: 16 }}><b>Overdue queue</b><span className="note">First {data.overdue.length} active overdue loans</span></div>{data.overdue.slice(0, 5).map(item => <div className="row" key={item.id}><span><b>{item.title}</b><br /><small className="note">{item.member} · due {item.due}</small></span><span className="pill">{number(item.daysLate)} days late</span></div>)}</> : <p className="note">No overdue loans. The circulation queue is clear.</p>}
    </section>
  );
}

export default function LibraryPage({ module, state, can }) {
  return <ModuleWorkspace definition={definition} module={module} state={state} can={can} dashboard={<Circulation state={state} />} />;
}
