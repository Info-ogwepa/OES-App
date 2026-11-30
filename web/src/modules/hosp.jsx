import React from 'react';
import ModuleWorkspace, { HOSP_DEPARTMENTS, HOSP_PAGES } from './ModuleWorkspace.jsx';
import { formatDateTime, formatMoney, formatNumber } from './formatters.js';

export const fields = {
  bed: ['ward', 'number'],
  patient: ['name', 'dob', 'gender', 'bed', 'allergies', 'insurer', 'policyNo'],
  appointment: ['patient', 'doctor', 'start', 'minutes', 'reason'],
  visit: ['patient', 'clinician', 'reason', 'state'],
  diagnosis: ['patient', 'code', 'description', 'onsetDate', 'resolvedDate'],
  vaccination: ['patient', 'vaccine', 'dose', 'administeredAt', 'lot', 'nextDue'],
  vitals: ['patient', 'resp', 'spo2', 'sbp', 'pulse', 'temp', 'consciousness', 'onOxygen'],
  order: ['patient', 'type', 'item', 'priority', 'testCode'],
  labtest: ['code', 'name', 'unit', 'refLow', 'refHigh', 'criticalLow', 'criticalHigh'],
  specimen: ['order', 'state'],
  charge: ['patient', 'description', 'qty', 'amount', 'tariff'],
  bill: ['patient'],
  claim: ['patient', 'insurer', 'amount', 'state', 'reason'],
  surgery: ['patient', 'procedure', 'theatre', 'surgeon', 'start', 'minutes'],
  department: ['code', 'name', 'head', 'location', 'phone', 'capacity', 'active'],
  staff: ['name', 'department', 'role', 'specialty', 'license', 'email', 'active'],
  referral: ['patient', 'fromDepartment', 'toDepartment', 'reason', 'priority', 'status'],
  equipment: ['department', 'name', 'assetCode', 'status', 'location', 'nextService'],
  roster: ['department', 'staff', 'date', 'shift', 'start', 'end'],
  mar: ['patient', 'order', 'dose', 'route'],
};

const definition = { id: 'hosp', name: 'Hospital', summary: 'Patient flow, clinical services and operational activity.', pages: [], actions: [] };

function HospitalOperations({ state }) {
  const data = state.hospDashboard;
  if (!data) return <section className="card crm-board"><div className="skel" /><div className="skel" /></section>;
  const number = value => formatNumber(value, state.org);
  const metrics = [
    ['Bed occupancy', `${number(data.beds.occupied)} / ${number(data.beds.total)}`, `${number(data.beds.occupancyPercent)}% · ${number(data.beds.available)} available`],
    ['NEWS2 escalation', data.atRisk, 'admitted patients at score 5+'],
    ['Appointments today', data.appointmentsToday, 'scheduled outpatient activity'],
    ['Waiting visits', data.waitingVisits, 'outpatient queue'],
    ['Pending lab orders', data.labPending, 'worklist outstanding'],
    ['Critical results logged', data.criticalResults, 'verify follow-up in the patient chart'],
    ['Open claims', number(data.claims.outstanding), formatMoney(data.claims.amount, state.org)],
  ];
  return (
    <section className="card crm-board" aria-label="Hospital operations workbench">
      <div className="crm-board-head">
        <div><h3>Hospital operations</h3><span className="note">Patient flow, acuity escalation and service workload</span></div>
        <div style={{ display: 'flex', gap: 8 }}><button className="chip" data-hosp-book="1">＋ Book appointment</button><button className="chip" data-hosp-refresh="1">↻ Refresh</button></div>
      </div>
      <div className="crm-kpis">{metrics.map(([label, value, note]) => <div className="crm-kpi" key={label}><span>{label}</span><strong>{value}</strong><small>{note}</small></div>)}</div>
    </section>
  );
}

function PatientRecords({ state, can }) {
  const rows = state.recs.map((record, index) => (
    <div className="record-card rr" data-rd={index} key={record.id} tabIndex="0" role="button">
      <div className="record-meta">
        <div style={{ minWidth: 0 }}>
          <span className="record-kind">{record.data?.kind || 'Hospital'}</span><br />
          <span className="record-title">{record.title}</span>
          {record.pending && <span className="tag">pending sync</span>}<br />
          <span className="note">{record.detail}</span>
          <div className="stp">{state.stat.map((_, step) => <i className={step <= record.status ? 'on' : ''} key={step} />)}</div>
        </div>
        <div style={{ whiteSpace: 'nowrap' }}>
          {record.data?.total && !record.data?.paid && <button className="pill" data-pay={record.id}>💳 Pay</button>}
          {can('hosp:update') ? <button className="pill" data-s={index}>{state.stat[record.status]}</button> : <span className="pill">{state.stat[record.status]}</span>}
          {can('hosp:delete') && <button className="pill" data-d={index} aria-label="Delete">✕</button>}
        </div>
      </div>
    </div>
  ));
  return rows.length ? rows : <p className="note">No patient records are in this state.</p>;
}

function HospitalRecords({ state, can }) {
  const data = state.hospData || {};
  const page = state.hospPage;
  const rows = <PatientRecords state={state} can={can} />;
  const create = kind => <button className="chip" data-hosp-create={kind}>＋ {kind === 'visit' ? 'Register visit' : `Add ${kind}`}</button>;

  if (['Registered', 'Admitted', 'Discharged'].includes(page)) {
    const icon = page === 'Registered' ? '📝' : page === 'Admitted' ? '🛏️' : '📤';
    const action = page === 'Registered' ? <button className="chip" data-hosp-create="patient">＋ Register patient</button>
      : page === 'Admitted' ? <button className="chip" data-hosp-create="bed">＋ Add bed</button> : null;
    const description = page === 'Registered' ? 'Patients awaiting admission' : page === 'Admitted' ? 'Current admitted inpatients' : 'Recently discharged patient records';
    return <section className="card"><div className="row" style={{ border: 0 }}><div><b>{icon} {page} patients</b><br /><span className="note">{description}</span></div>{action}</div>{rows}</section>;
  }
  if (page === 'Outpatient queue') return (
    <section className="card"><div className="row" style={{ border: 0 }}><b>🚶 Outpatient queue</b>{create('visit')}</div>
      {data.queue?.length ? data.queue.map(item => (
        <div className="row" key={item.id}><div><b>{item.patient || item.title || 'Patient'}</b><br />        <span className="note">{item.reason || 'Visit'} · {item.clinician || 'Unassigned'}{item.arrivedAt ? ` · ${formatDateTime(item.arrivedAt, state.org)}` : ''}</span></div>
          <div><span className="pill">{item.state || 'waiting'}</span> {item.state === 'waiting' && <button className="pill" data-hosp-visit={`${item.id}|triage`}>Start triage</button>} {item.state === 'triage' && <button className="pill" data-hosp-visit={`${item.id}|in-progress`}>Start consultation</button>} {item.state === 'in-progress' && <button className="pill" data-hosp-visit={`${item.id}|completed`}>Complete</button>}</div>
        </div>
      )) : <p className="note">The outpatient queue is empty. Register a visit to begin patient flow.</p>}
    </section>
  );
  if (page === 'Appointments') return (
    <section className="card"><div className="row" style={{ border: 0 }}><b>📅 Appointments</b><button className="chip" data-hosp-book="1">＋ Book appointment</button></div>
      {data.appointments?.length ? data.appointments.map(item => (
        <div className="row" key={item.id}><div><b>{item.patient || item.title || 'Patient'}</b><br /><span className="note">{item.doctor || 'Doctor'} · {item.reason || 'Consultation'}</span></div>
          <div><span className="pill">{item.start ? formatDateTime(item.start, state.org) : item.status}</span> {item.status < 2 && <button className="pill" data-hosp-cancel={item.id}>Cancel</button>}</div>
        </div>
      )) : <p className="note">No appointments scheduled for today. Book the next available consultation.</p>}
    </section>
  );
  if (page === 'Ward census') return (
    <section className="card"><div className="row" style={{ border: 0 }}><b>🏥 Ward census</b><button className="chip" data-hosp-create="bed">＋ Add bed</button></div>
      {data.census?.wards?.length ? data.census.wards.map(ward => <div className="row" key={ward.ward}><div><b>{ward.ward}</b><br /><span className="note">{ward.occupied} occupied · {ward.beds - ward.occupied} available</span></div><span className="pill">{ward.occupancyPercent}%</span></div>) : <p className="note">No ward beds have been configured. Add beds to enable admissions.</p>}
    </section>
  );
  if (page === 'Lab worklist' || page === 'Laboratory') return (
    <section className="card"><div className="row" style={{ border: 0 }}><b>🧪 Laboratory worklist</b><button className="chip" data-hosp-create="labtest">＋ Configure test</button></div>
      {data.lab?.length ? data.lab.map(item => <div className="row" key={item.id}><div><b>{item.title || item.patient || item.testCode || 'Lab order'}</b><br /><span className="note">{item.testCode || 'Test'} · {item.priority || 'routine'}</span></div><div><span className="pill">{item.specimen || 'awaiting specimen'}</span> {item.specimen === 'collected' && <button className="pill" data-hosp-create="result">Enter result</button>}</div></div>) : <p className="note">No active laboratory work. Create a lab test and specimen to start the workflow.</p>}
    </section>
  );
  if (page === 'Claims summary' || page === 'Claims') return (
    <section className="card"><div className="row" style={{ border: 0 }}><b>🧾 {page === 'Claims' ? 'Insurance and claims' : 'Claims summary'}</b><button className="chip" data-hosp-create="claim">＋ Create claim</button></div>
      {data.claims?.insurers?.length ? data.claims.insurers.map(item => <div className="row" key={item.insurer}><div><b>{item.insurer}</b><br /><span className="note">{item.submitted} submitted · {item.approved} approved{page === 'Claims' ? ` · ${item.rejected} rejected` : ''} · {item.paid} paid</span></div><span className="pill">{formatMoney(item.outstanding || 0, state.org)}</span></div>) : <p className="note">{page === 'Claims' ? 'No claims recorded.' : 'No insurer claims have been recorded. Add an insurer and create a claim.'}</p>}
    </section>
  );
  if (page === 'Theatre schedule' || page === 'Theatre') return (
    <section className="card"><div className="row" style={{ border: 0 }}><b>🔪 Theatre schedule</b><button className="chip" data-hosp-create="surgery">＋ Schedule surgery</button></div>
      {data.theatre?.theatres && Object.keys(data.theatre.theatres).length ? Object.entries(data.theatre.theatres).map(([theatre, procedures]) => <div className="row" key={theatre}><div><b>{theatre}</b>{procedures.map(procedure => <div className="note" key={`${procedure.start}-${procedure.procedure}`}>{procedure.start} · {procedure.procedure} · {procedure.surgeon} · {procedure.checklistComplete ? 'Checklist complete' : 'Checklist incomplete'}</div>)}</div></div>) : <p className="note">No theatre procedures are scheduled. Schedule surgery from the new-surgery form.</p>}
    </section>
  );
  const department = HOSP_DEPARTMENTS.find(item => item[0] === page);
  if (page === 'Departments') return (
    <section className="card"><div className="row" style={{ border: 0 }}><div><b>🏢 Hospital departments</b><p className="note">Manage clinical and administrative departments. Select any department from the Departments menu to open its workspace.</p></div><button className="chip" data-hosp-create="department">＋ Add department</button></div>
      {state.hospDepartments?.length ? state.hospDepartments.map(item => <div className="row" key={item.id}><div><b>{item.data.name || item.title}</b><br /><span className="note">{item.data.code || 'No code'} · {item.data.location || 'Location not set'} · {item.data.active === false ? 'Inactive' : 'Active'}</span></div><button className="pill" data-hp={`department:${item.id}`}>Open workspace</button></div>) : <p className="note">No department records yet. Add a department to configure ownership, capacity and contact details.</p>}
    </section>
  );
  if (department || page.startsWith('department:')) {
    const customDepartment = state.hospDepartments?.find(item => page === `department:${item.id}`);
    return <section className="card"><b>{customDepartment?.data.name || department?.[2]}</b><p className="note">Department workspace · patients, appointments, referrals, staffing and operational activity.</p>
      {customDepartment && <p className="note">{customDepartment.data.code || ''} · {customDepartment.data.location || 'Location not set'} · Capacity {formatNumber(customDepartment.data.capacity || 0, state.org)}</p>}
      <div className="f"><button className="chip" data-hosp-book="1">＋ Book patient</button><button className="chip" data-hosp-create="referral">＋ Refer patient</button><button className="chip" data-hosp-create="roster">＋ Add roster</button></div>
    </section>;
  }
  if (page === 'Radiology') return <section className="card"><b>📡 Radiology</b><div className="row"><div><b>Imaging orders</b><br /><span className="note">X-ray, CT, MRI, ultrasound and fluoroscopy workflows</span></div><button className="chip" data-hosp-create="order">＋ Create imaging order</button></div></section>;
  if (page === 'Pharmacy') return <section className="card"><b>💊 Pharmacy</b><div className="row"><div><b>Medication and dispensing</b><br /><span className="note">Prescriptions, stock batches, FEFO and MAR administration</span></div><button className="chip" data-hosp-create="mar">＋ Record administration</button></div></section>;
  if (page === 'Referrals') return <section className="card"><b>↗️ Interdepartmental referrals</b><p className="note">Create, route and track patient referrals between hospital departments.</p><button className="chip" data-hosp-create="referral">＋ Create referral</button></section>;
  if (page === 'Staff') return <section className="card"><b>👩‍⚕️ Staff directory</b><p className="note">Manage clinicians, nurses, pharmacists, technicians and allied-health staff.</p><button className="chip" data-hosp-create="staff">＋ Add staff</button></section>;
  if (page === 'Rosters') return <section className="card"><b>📆 Staff rosters</b><p className="note">Plan morning, evening and night shifts by department.</p><button className="chip" data-hosp-create="roster">＋ Add roster</button></section>;
  if (page === 'Equipment') return <section className="card"><b>⚙️ Medical equipment</b><p className="note">Track availability, in-use status, maintenance and service dates.</p><button className="chip" data-hosp-create="equipment">＋ Add equipment</button></section>;
  return <section className="card">{rows}</section>;
}

export { HOSP_DEPARTMENTS, HOSP_PAGES };
export default function HospitalPage({ module, state, can }) {
  return <>
    <ModuleWorkspace definition={definition} module={module} state={state} can={can} dashboard={<HospitalOperations state={state} />} />
    {state.hospPage !== 'All' && <HospitalRecords state={state} can={can} />}
  </>;
}
