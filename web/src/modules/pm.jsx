import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import { formatDate, formatNumber } from './formatters.js';

export const fields = {
  task: ['assignee', 'priority', 'startDate', 'dueDate', 'estimateH', 'dependsOn', 'milestone', 'description'],
  timesheet: ['task', 'hours', 'date', 'note'],
};

const definition = {
  id: 'pm',
  name: 'Projects',
  summary: 'Plan delivery, manage dependencies, track time and monitor project health.',
  pages: [['Overview', ''], ['Tasks', 'task'], ['Timesheets', 'timesheet']],
  actions: ['burn chart'],
};

function ProjectOverview({ state, can }) {
  const progress = state.pmProgress || {};
  const tasks = progress.tasks || [];
  const hoursByDate = progress.dailyHours || [];
  const maxDailyHours = Math.max(1, ...hoursByDate.map(item => item.hours));
  const assigneeLoad = Object.values(tasks.reduce((groups, task) => {
    const name = task.assignee || 'Unassigned';
    const group = groups[name] || (groups[name] = { name, tasks: 0, estimateH: 0 });
    group.tasks += 1;
    group.estimateH += task.estimateH || 0;
    return groups;
  }, {})).sort((a, b) => b.estimateH - a.estimateH || b.tasks - a.tasks).slice(0, 5);
  const number = value => formatNumber(value, state.org);

  return (
    <section className="card crm-board" aria-label="Project delivery overview">
      <div className="crm-board-head">
        <div><h3>Project delivery</h3><span className="note">{definition.summary}</span></div>
        <button className="chip" data-module-refresh="1">↻ Refresh</button>
      </div>
      <div className="crm-kpis">
        {[
          ['Tasks', number(progress.total), 'planned work items'],
          ['Delivery', `${number(progress.percent)}%`, `${number(progress.done)} completed`],
          ['Blocked', number(progress.blocked), 'waiting on dependencies'],
          ['Overdue', number(progress.overdue), 'open tasks past due'],
          ['Time logged', `${number(progress.loggedHours)} h`, `${number(progress.timesheets)} time entries`],
          ['Estimate', `${number(progress.plannedHours)} h`, `${number(progress.remainingHours)} h remaining`],
        ].map(([label, value, note]) => (
          <div className="crm-kpi" key={label}><span>{label}</span><strong>{value}</strong><small>{note}</small></div>
        ))}
      </div>
      <div className="project-actions">
        {can('pm:create') && <button className="chip" data-module-action="log time">＋ Log time</button>}
        <button className="chip" data-mp="Tasks" data-mkind="task">View task board</button>
        <button className="chip" data-mp="Timesheets" data-mkind="timesheet">View timesheets</button>
      </div>
      <div className="project-insights">
        <section className="project-panel" aria-label="Recent time entries">
          <b>Hours logged</b>
          <span className="note">Daily activity · most recent 14 dates with entries</span>
          {hoursByDate.length ? (
            <div className="project-hours" role="list">
              {hoursByDate.map(item => (
                <div className="project-hour-row" key={item.date} role="listitem">
                  <span>{formatDate(item.date, state.org)}</span>
                  <div className="project-progress-track" role="img" aria-label={`${number(item.hours)} hours`}>
                    <span style={{ width: `${Math.min(100, item.hours / maxDailyHours * 100)}%` }} />
                  </div>
                  <b>{number(item.hours)} h</b>
                </div>
              ))}
            </div>
          ) : <p className="note">No project time has been logged yet.</p>}
        </section>
        <section className="project-panel" aria-label="Team workload">
          <b>Team workload</b>
          <span className="note">Planned effort by assignee</span>
          {assigneeLoad.length ? assigneeLoad.map(person => (
            <div className="row" key={person.name}>
              <span><b>{person.name}</b><br /><small className="note">{number(person.tasks)} task(s)</small></span>
              <span className="pill">{number(person.estimateH)} h</span>
            </div>
          )) : <p className="note">Create tasks and assign owners to see workload here.</p>}
        </section>
      </div>
      <section className="project-panel project-task-health" aria-label="Task budget and schedule">
        <div className="crm-board-head"><div><b>Task health</b><span className="note">Time budget, blockers and next due dates · {number(progress.unassigned)} unassigned</span></div></div>
        {tasks.length ? tasks.slice(0, 8).map(task => (
          <div className="project-task" key={task.id}>
            <div className="project-task-head">
              <span><b>{task.title}</b><br /><small className="note">{task.assignee || 'Unassigned'} · {task.priority}{task.milestone ? ` · ${task.milestone}` : ''}</small></span>
              <span className={`pill ${task.overBudget || task.blockedBy ? 'project-warning' : ''}`}>
                {task.blockedBy ? `Blocked by ${task.blockedBy}` : task.dueDate ? `Due ${formatDate(task.dueDate, state.org)}` : task.status === 2 ? 'Complete' : 'No due date'}
              </span>
            </div>
            {task.estimateH != null && (
              <>
                <div className="project-progress-track" role="progressbar" aria-label={`${task.title} estimated-hours burn`}
                  aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.min(100, task.percent || 0)}>
                  <span className={task.overBudget ? 'over' : ''} style={{ width: `${Math.min(100, task.percent || 0)}%` }} />
                </div>
                <small className="note">{number(task.loggedH)} h logged of {number(task.estimateH)} h estimate{task.overBudget ? ' · over budget' : ''}</small>
              </>
            )}
          </div>
        )) : <p className="note">Create a task to start tracking delivery and dependencies.</p>}
      </section>
      {can('pm:create') && (
        <p className="note">Time entries are permission-checked, linked to open tasks and validated against the 24-hour daily cap.</p>
      )}
    </section>
  );
}

export default function ProjectsPage({ module, state, can }) {
  return (
    <ModuleWorkspace
      definition={definition}
      module={module}
      state={state}
      can={can}
      dashboard={<ProjectOverview state={state} can={can} />}
    />
  );
}
