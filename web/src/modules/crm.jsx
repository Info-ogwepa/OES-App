import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import { formatMoney, formatNumber } from './formatters.js';

export const fields = {
  contact: ['email', 'name', 'phone', 'company'],
  lead: ['name', 'email', 'source', 'interest'],
  deal: ['name', 'value', 'probability', 'contact'],
};

const definition = {
  id: 'crm', name: 'CRM', summary: 'Contacts, leads, deals and conversion performance.',
  pages: [['Overview', ''], ['Contacts', 'contact'], ['Leads', 'lead'], ['Deals', 'deal']],
  actions: ['pipeline', 'convert lead'],
};

function Pipeline({ state }) {
  const pipeline = state.crmPipeline;
  if (!pipeline) return <section className="card crm-board"><div className="skel" /></section>;
  const fmt = value => formatNumber(value, state.org);
  const rate = pipeline.leads.total ? `${Math.round(pipeline.leads.converted / pipeline.leads.total * 100)}%` : '—';
  const max = Math.max(1, ...pipeline.stages.map(stage => stage.leads + stage.deals));
  const items = [
    ['Contacts', fmt(pipeline.contacts.total), 'in your view'],
    ['Open leads', fmt(pipeline.leads.active), `${fmt(pipeline.leads.total)} total`],
    ['Lead conversion', rate, `${fmt(pipeline.leads.converted)} converted`],
    ['Average lead score', fmt(pipeline.leads.averageScore), 'out of 100'],
    ['Open deals', fmt(pipeline.deals.open), `${fmt(pipeline.deals.won)} won`],
    ['Weighted forecast', formatMoney(pipeline.deals.weightedValue, state.org), 'Open deal value'],
  ];
  return (
    <section className="card crm-board" aria-label="CRM pipeline snapshot">
      <div className="crm-board-head"><div><h3>Pipeline snapshot</h3><span className="note">Live sales pipeline and weighted forecast</span></div><button className="chip" data-crm-refresh="1">↻ Refresh</button></div>
      <div className="crm-kpis">{items.map(([label, value, note]) => <div className="crm-kpi" key={label}><span>{label}</span><strong>{value}</strong><small>{note}</small></div>)}</div>
      <div className="crm-stages">{pipeline.stages.map(stage => (
        <div className="crm-stage" key={stage.label}><span>{stage.label}</span><b>{fmt(stage.leads)} leads · {fmt(stage.deals)} deals</b><i style={{ width: `${Math.max(4, (stage.leads + stage.deals) / max * 100)}%` }} /></div>
      ))}</div>
    </section>
  );
}

export default function CrmPage({ module, state, can }) {
  return <ModuleWorkspace definition={definition} module={module} state={state} can={can} dashboard={<Pipeline state={state} />} />;
}
