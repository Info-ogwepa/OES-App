import React from 'react';
import { formatDateTime, formatNumber } from './formatters.js';

export default function ModuleOperations({ definition, state, metrics }) {
  const dashboard = state.moduleDashboard || {};
  const kindRows = dashboard.kinds || [];
  const statusRows = dashboard.statuses || [];
  const recent = dashboard.recent || [];
  const number = value => formatNumber(value, state.org);
  const countKinds = names => {
    const kinds = Array.isArray(names) ? names : [names];
    return kindRows.filter(row => kinds.includes(row.kind)).reduce((sum, row) => sum + row.count, 0);
  };

  return (
    <section className="card crm-board module-operations" aria-label={`${definition.name} operational overview`}>
      <div className="crm-board-head">
        <div><h3>{definition.name} operations</h3><span className="note">{definition.summary}</span></div>
        <button className="chip" data-module-refresh="1">↻ Refresh data</button>
      </div>
      <div className="crm-kpis">
        {metrics.map(metric => (
          <div className="crm-kpi" key={metric.label}>
            <span>{metric.label}</span>
            <strong>{number(metric.status == null ? countKinds(metric.kinds || metric.kind) : statusRows.find(row => row.status === metric.status)?.count || 0)}</strong>
            <small>{metric.note}</small>
          </div>
        ))}
        <div className="crm-kpi">
          <span>Visible records</span>
          <strong>{number(state.total || 0)}</strong>
          <small>in the current workspace</small>
        </div>
      </div>
      <div className="module-operations-grid">
        <section className="project-panel" aria-label="Workflow status">
          <b>Workflow status</b>
          <span className="note">Live counts across records you can access</span>
          {statusRows.length ? statusRows.map((row, index) => (
            <div className="module-ops-row" key={`${row.label}-${index}`}>
              <span>{row.label}</span><b>{number(row.count)}</b>
            </div>
          )) : <p className="note">No workflow records yet.</p>}
        </section>
        <section className="project-panel" aria-label="Record types">
          <b>Work queues</b>
          <span className="note">Select a queue to open its records</span>
          {kindRows.length ? kindRows.map(row => (
            <button className="module-ops-row module-ops-link" key={row.kind}
              data-mkind={row.kind === 'record' ? '' : row.kind}>
              <span>{row.kind === 'record' ? 'General records' : row.kind}</span><b>{number(row.count)} →</b>
            </button>
          )) : <p className="note">Create a record to populate the operational queues.</p>}
        </section>
      </div>
      <section className="project-panel module-ops-activity" aria-label="Recent activity">
        <b>Recent activity</b>
        <span className="note">Latest changes in this module</span>
        {recent.length ? recent.map(record => (
          <div className="row" key={record.id}>
            <span><b>{record.title}</b><br /><small className="note">{record.kind} · {formatDateTime(record.updatedAt, state.org)}</small></span>
            <span className="pill">{state.stat[record.status] || 'Active'}</span>
          </div>
        )) : <p className="note">No recent activity to show.</p>}
      </section>
    </section>
  );
}
