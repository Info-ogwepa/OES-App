import React from 'react';
import { formatDateTime, formatNumber } from './formatters.js';

function Kpi({ label, value, note }) {
  return <div className="crm-kpi"><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</div>;
}

function DefaultDashboard({ definition, module, state }) {
  const live = state.moduleDashboard;
  const dashboard = module.customization?.dashboard || {};
  const statuses = live?.statuses || state.stat.map((label, status) => ({
    label,
    count: state.recs.filter(record => record.status === status).length,
  }));
  const kinds = live?.kinds || [];
  const recent = live?.recent || [];

  return (
    <section className="card crm-board" aria-label={`${definition.name} workspace`}>
      <div className="crm-board-head">
        <div><h3>{definition.name} workspace</h3><span className="note">{definition.summary}</span></div>
        <button className="chip" data-module-refresh="1">↻ Refresh</button>
      </div>
      {(dashboard.showStatusCards !== false || dashboard.showRecordTypeCards !== false) && (
        <div className="crm-kpis">
          {dashboard.showStatusCards !== false && statuses.map((item, index) => (
            <Kpi key={`${item.label}-${index}`} label={item.label} value={formatNumber(item.count, state.org)} />
          ))}
          {dashboard.showStatusCards !== false && <Kpi label="Visible records" value={formatNumber(state.total, state.org)} />}
          {dashboard.showRecordTypeCards !== false && kinds.map(item => (
            <Kpi key={item.kind} label={item.kind} value={formatNumber(item.count, state.org)} note="record type" />
          ))}
        </div>
      )}
      {definition.pages.length > 1 && (
        <div className="chipset">
          {definition.pages.filter(([, kind]) => kind).map(([label, kind]) => (
            <button key={label} className={`chip ${state.rq.kind === kind ? 'on' : ''}`} data-mkind={kind}>{label}</button>
          ))}
        </div>
      )}
      {dashboard.showRecentActivity !== false && recent.length > 0 && (
        <>
          <div className="crm-board-head" style={{ marginTop: 16 }}><b>Recent activity</b><span className="note">Latest updated records</span></div>
          {recent.map(record => (
            <div className="row" key={record.id}>
              <span><b>{record.title}</b><br /><small className="note">{record.kind} · {formatDateTime(record.updatedAt, state.org)}</small></span>
              <span className="pill">{module.statuses[record.status] || 'Active'}</span>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

export default function ModuleWorkspace({ definition, module, state, can, dashboard }) {
  if (!module) return null;
  const selectedDepartment = definition.id === 'hosp' && (
    HOSP_PAGES.includes(state.hospPage) && HOSP_DEPARTMENTS.some(([name]) => name === state.hospPage)
    || state.hospPage === 'Departments'
    || state.hospPage.startsWith('department:')
  );
  const knownDepartments = new Set(HOSP_DEPARTMENTS.map(([name]) => name.toLocaleLowerCase()));
  const extraDepartments = (state.hospDepartments || []).filter(record =>
    record.data.name && !knownDepartments.has(record.data.name.toLocaleLowerCase()));

  return (
    <>
      {definition.id !== 'hosp' && (
        <nav className="chips module-pages" aria-label={`${definition.name} pages`}>
          {definition.pages.map(([label, kind, status]) => (
            <button key={label} className={`chip ${state.modulePage === label ? 'on' : ''}`}
              data-mp={label} data-mkind={kind} aria-current={state.modulePage === label ? 'page' : undefined}
              data-mstatus={status}
              aria-pressed={state.modulePage === label}>{label}</button>
          ))}
        </nav>
      )}
      {definition.id === 'hosp' && (
        <div className="hosp-nav">
          <div className="chips hosp-pages">
            {HOSP_PAGES.map(page => (
              <button key={page} className={`chip ${state.hospPage === page ? 'on' : ''}`}
                data-hp={page} aria-current={state.hospPage === page ? 'page' : undefined}
                aria-pressed={state.hospPage === page}>{(HOSP_ICONS[page] ? `${HOSP_ICONS[page]} ` : '') + page}</button>
            ))}
          </div>
          <details className="hosp-department-dropdown" open={selectedDepartment}>
            <summary className={`chip ${selectedDepartment ? 'on' : ''}`} aria-label="Toggle hospital departments">🏥 Departments ▾</summary>
            <div className="hosp-department-menu">
              <button className={`chip ${state.hospPage === 'Departments' ? 'on' : ''}`} data-hp="Departments">⚙️ Manage departments</button>
              {HOSP_DEPARTMENTS.map(([page, icon]) => (
                <button key={page} className={`chip ${state.hospPage === page ? 'on' : ''}`} data-hp={page}>{icon} {page}</button>
              ))}
              {extraDepartments.map(record => (
                <button key={record.id} className={`chip ${state.hospPage === `department:${record.id}` ? 'on' : ''}`}
                  data-hp={`department:${record.id}`}>🏥 {record.data.name}</button>
              ))}
            </div>
          </details>
        </div>
      )}
      {module.customization?.dashboard?.showOperationalSummary !== false && (
        dashboard || <DefaultDashboard definition={definition} module={module} state={state} />
      )}
      {definition.actions.length > 0 && (
        <section className="card">
          <b>Operational actions</b>
          <div className="chips" style={{ marginTop: 8 }}>
            {definition.actions.map(action => (
              <button key={action} className="chip" data-module-action={action}>
                {action[0].toUpperCase() + action.slice(1)}
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export const HOSP_PAGES = ['All', 'Registered', 'Admitted', 'Discharged', 'Outpatient queue', 'Appointments', 'Ward census', 'Lab worklist', 'Claims summary', 'Theatre schedule', 'Claims', 'Referrals', 'Staff', 'Rosters', 'Equipment'];
export const HOSP_DEPARTMENTS = [
  ['Emergency', '🚨', 'Emergency / A&E'], ['Inpatient', '🛏️', 'Inpatient / Admissions'], ['Outpatient', '🩺', 'Outpatient / Ambulatory'],
  ['ICU', '❤️', 'Intensive Care'], ['Maternity', '👶', 'Obstetrics & Maternity'], ['Paediatrics', '🧒', 'Paediatrics'],
  ['Neonatal', '🍼', 'Neonatal / NICU'], ['Surgery', '🧷', 'Surgical Services'], ['Theatre', '🔪', 'Operating Theatre'],
  ['Anaesthesiology', '💉', 'Anaesthesiology'], ['General medicine', '🩺', 'General Medicine'], ['Cardiology', '🫀', 'Cardiology'],
  ['Neurology', '🧠', 'Neurology'], ['Orthopaedics', '🦴', 'Orthopaedics'], ['Oncology', '🎗️', 'Oncology'],
  ['Dialysis', '🩸', 'Renal / Dialysis'], ['Nephrology', '🧬', 'Nephrology'], ['Urology', '⚕️', 'Urology'],
  ['Gastroenterology', '🫁', 'Gastroenterology'], ['Pulmonology', '🌬️', 'Pulmonology'], ['Endocrinology', '🧪', 'Endocrinology'],
  ['Mental health', '🧘', 'Psychiatry & Mental Health'], ['Dermatology', '🩹', 'Dermatology'], ['Dental', '🦷', 'Dental'],
  ['Ophthalmology', '👁️', 'Ophthalmology'], ['ENT', '👂', 'Ear, Nose & Throat'], ['Physiotherapy', '🏃', 'Physiotherapy & Rehabilitation'],
  ['Rehabilitation', '♿', 'Rehabilitation'], ['Nutrition', '🥗', 'Dietetics & Nutrition'], ['Laboratory', '🧪', 'Laboratory'],
  ['Pathology', '🔬', 'Pathology'], ['Radiology', '📡', 'Radiology & Imaging'], ['Pharmacy', '💊', 'Pharmacy'],
  ['Blood bank', '🩸', 'Blood Bank & Transfusion'], ['Infection control', '🛡️', 'Infection Prevention & Control'],
  ['Social work', '🤝', 'Social Work'], ['Medical records', '🗃️', 'Medical Records & Health Information'],
  ['Ambulance services', '🚑', 'Ambulance & Transport'], ['CSSD', '🧼', 'Sterile Services (CSSD)'],
  ['Administration', '🏢', 'Hospital Administration'],
];
const HOSP_ICONS = {
  'Outpatient queue': '🚶', Appointments: '📅', 'Ward census': '🏥', Laboratory: '🧪', Radiology: '📡', Pharmacy: '💊',
  Theatre: '🔪', Emergency: '🚨', Inpatient: '🛏️', Outpatient: '🩺', ICU: '❤️', Maternity: '👶', Paediatrics: '🧒',
  Surgery: '🧷', Cardiology: '🫀', Neurology: '🧠', Orthopaedics: '🦴', Oncology: '🎗️', Dialysis: '🩸',
  'Mental health': '🧘', Dental: '🦷', Physiotherapy: '🏃', Nutrition: '🥗', Claims: '🧾', Referrals: '↗️',
  Staff: '👩‍⚕️', Rosters: '📆', Equipment: '⚙️',
};
