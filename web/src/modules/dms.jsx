import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import { formatNumber } from './formatters.js';

export const fields = {
  document: ['name', 'classification', 'retainUntil', 'category', 'requiredApprovals', 'text', 'tags', 'checksum', 'legalHold'],
};

const definition = {
  id: 'dms', name: 'Documents', summary: 'Document lifecycle, approvals, retention and content governance.',
  pages: [['Overview', ''], ['Documents', 'document'], ['Approvals', 'document', 1], ['Retention', 'document']],
  actions: ['content search', 'approvals', 'share links', 'versions'],
};

function Governance({ state }) {
  const data = state.dmsDashboard;
  if (!data) return <section className="card crm-board"><div className="skel" /><div className="skel" /></section>;
  const number = value => formatNumber(value, state.org);
  const metrics = [
    ['Documents', data.total, 'visible records'], ['Awaiting approval', data.review, 'review queue'],
    ['Retention overdue', data.overdue, 'governance action'], ['Due in 30 days', data.dueSoon, 'plan disposition'],
    ['Legal holds', data.legalHold, 'protected from deletion'], ['Unindexed files', data.unindexed, 'extraction may need review'],
  ];
  return (
    <section className="card crm-board" aria-label="Document governance workbench">
      <div className="crm-board-head"><div><h3>Document governance</h3><span className="note">Approval workload, retention risk and content indexing</span></div><button className="chip" data-dms-refresh="1">↻ Refresh</button></div>
      <div className="crm-kpis">{metrics.map(([label, value, note]) => <div className="crm-kpi" key={label}><span>{label}</span><strong>{number(value)}</strong><small>{note}</small></div>)}</div>
      <div className="crm-board-head" style={{ marginTop: 16 }}><b>Priority queue</b><span className="note">{number(data.locked)} currently locked</span></div>
      {data.queue.length ? data.queue.map(item => (
        <button className="row rr" data-dms-q={item.title} key={item.id}>
          <span><b>{item.title}</b><br /><small className="note">{item.reason}{item.retainUntil ? ` · ${item.retainUntil}` : ''} · {item.classification}</small></span>
          <span className="tag">{item.status === 1 ? 'In review' : 'Retention'}</span>
        </button>
      )) : <p className="note">No approval or retention items need attention.</p>}
    </section>
  );
}

export default function DmsPage({ module, state, can }) {
  return <ModuleWorkspace definition={definition} module={module} state={state} can={can} dashboard={<Governance state={state} />} />;
}
