import React, { useEffect, useState } from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import { formatNumber } from './formatters.js';

export const fields = {
  document: ['name', 'classification', 'retainUntil', 'category', 'requiredApprovals', 'text', 'tags', 'checksum', 'legalHold'],
};

const definition = {
  id: 'dms', name: 'Documents', summary: 'Integrated content management for secure files, search, approvals, versions and records governance.',
  pages: [['Overview', ''], ['Documents', 'document'], ['Approvals', 'document', 1], ['Retention', 'document']],
  actions: ['approvals', 'share links', 'versions'],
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

function ContentSearch({ api, onOpenRecord }) {
  const [query, setQuery] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchRevision, setSearchRevision] = useState(0);
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const term = searchTerm;
    if (term.length < 2) {
      setResults(null);
      setError('');
      setLoading(false);
      return undefined;
    }

    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      setError('');
      api(`/dms/search?q=${encodeURIComponent(term)}`)
        .then(items => { if (active) setResults(items); })
        .catch(reason => { if (active) setError(reason.message); })
        .finally(() => { if (active) setLoading(false); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [api, searchRevision, searchTerm]);

  return (
    <section className="card crm-board" aria-label="Document content search">
      <div className="crm-board-head">
        <div><h3>Search the repository</h3><span className="note">Search document text, titles and tags.</span></div>
      </div>
      <form className="f" onSubmit={event => {
        event.preventDefault();
        setSearchTerm(query.trim());
        setSearchRevision(revision => revision + 1);
      }}>
        <input aria-label="Search document content" value={query} onChange={event => setQuery(event.target.value)}
          placeholder="Search document content…" />
        <button className="btn g" type="submit" disabled={query.trim().length < 2}>Search</button>
      </form>
      {loading && <p className="note" role="status">Searching…</p>}
      {error && <p className="err" role="alert">{error}</p>}
      {results && !loading && (results.length ? results.map(item => (
        <button className="row rr" type="button" key={item.id} onClick={() => onOpenRecord(item.id)}>
          <span><b>{item.title}</b><br /><small className="note">{item.snippet}</small></span>
          <span className="tag">Open</span>
        </button>
      )) : <p className="note">No matching documents.</p>)}
      {!results && query.trim().length < 2 && <p className="note">Enter at least 2 characters to search.</p>}
    </section>
  );
}

export default function DmsPage({ module, state, can, api, onOpenRecord }) {
  return <>
    <section className="card crm-board">
      <div className="crm-board-head">
        <div><h3>Enterprise content workspace</h3><span className="note">Manage documents here with the OES account, permissions, API and database.</span></div>
      </div>
      <p className="note">Upload files from a document record to run extraction and indexing, then manage approvals, versions, locks, sharing, retention and legal holds in its details.</p>
    </section>
    <ModuleWorkspace definition={definition} module={module} state={state} can={can}
      dashboard={<><Governance state={state} /><ContentSearch api={api} onOpenRecord={onOpenRecord} /></>} />
  </>;
}
