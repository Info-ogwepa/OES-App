import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import { formatNumber } from './formatters.js';

export const fields = {
  course: ['code', 'category', 'level', 'instructor', 'description'],
  lesson: ['course', 'section', 'order', 'content', 'videoUrl', 'durationMinutes'],
  assignment: ['course', 'dueDate', 'points', 'instructions'],
  submission: ['assignment', 'student', 'response'],
  review: ['course', 'student', 'rating', 'comment'],
  enrollment: ['course', 'student'],
  quiz: ['course', 'passMark', 'maxAttempts', 'questionText', 'optionOne', 'optionTwo', 'optionThree', 'optionFour', 'correctOption'],
  attempt: ['quiz', 'student', 'answers'],
  certificate: ['student', 'course', 'code', 'score'],
};

const definition = {
  id: 'lms', name: 'Learning', summary: 'Course delivery, curriculum, learner enrollment, assessments and certification.',
  pages: [['Overview', ''], ['Courses', 'course'], ['Curriculum', 'lesson'], ['Assignments', 'assignment'], ['Submissions', 'submission'], ['Reviews', 'review'], ['Enrollments', 'enrollment'], ['Quizzes', 'quiz'], ['Attempts', 'attempt'], ['Certificates', 'certificate']],
  actions: ['take quiz', 'submit assignment'],
};

function LearningOperations({ state }) {
  const kinds = state.moduleDashboard?.kinds || [];
  const count = kind => formatNumber(kinds.find(item => item.kind === kind)?.count || 0, state.org);
  const metrics = [['Courses', 'course', 'Available learning paths'], ['Lessons', 'lesson', 'Course curriculum'], ['Enrollments', 'enrollment', 'Learner registrations'], ['Assignments', 'assignment', 'Course work'], ['Quizzes', 'quiz', 'Assessments available'], ['Certificates', 'certificate', 'Issued after passing']];
  return (
    <section className="card crm-board" aria-label="Learning operations workbench">
      <div className="crm-board-head"><div><h3>Learning operations</h3><span className="note">{definition.summary}</span></div><button className="chip" data-module-refresh="1">↻ Refresh</button></div>
      <div className="crm-kpis">{metrics.map(([label, kind, note]) => <div className="crm-kpi" key={kind}><span>{label}</span><strong>{count(kind)}</strong><small>{note}</small></div>)}</div>
      <div className="chips">{definition.pages.filter(([, kind]) => kind).map(([label, kind]) => <button key={label} className="chip" data-mp={label} data-mkind={kind}>{label}</button>)}</div>
    </section>
  );
}

export default function LearningPage({ module, state, can }) {
  return <ModuleWorkspace definition={definition} module={module} state={state} can={can} dashboard={<LearningOperations state={state} />} />;
}
