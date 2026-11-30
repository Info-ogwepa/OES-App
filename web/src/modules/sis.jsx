import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  class: ['name', 'capacity'],
  student: ['studentId', 'class'],
  result: ['studentId', 'subject', 'score'],
  fee: ['studentId', 'term', 'amount'],
  attendance: ['class', 'date', 'present'],
  lesson: ['class', 'subject', 'teacher', 'day', 'start', 'end'],
};
const definition = { id: 'sis', name: 'School', summary: 'Classes, admissions, results, attendance and fees.', pages: [['Overview', ''], ['Classes', 'class'], ['Students', 'student'], ['Results', 'result'], ['Fees', 'fee'], ['Attendance', 'attendance'], ['Timetable', 'lesson']], actions: ['classes', 'attendance', 'timetable', 'fees'] };
export default function SchoolPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Students', kind: 'student', note: 'enrolment records' },
    { label: 'Classes', kind: 'class', note: 'class groups' },
    { label: 'Results', kind: 'result', note: 'assessment records' },
    { label: 'Attendance', kind: 'attendance', note: 'daily registers' },
  ]} />} {...props} />;
}
