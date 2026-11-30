import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
export const fields = {
  employee: ['email', 'salary'],
  leave: ['employee', 'from', 'to'],
  payroll: ['month'],
  attendance: ['employee', 'date', 'in', 'out'],
  review: ['employee', 'rating', 'period', 'comment'],
};
const definition = { id: 'hr', name: 'HR & Payroll', summary: 'People operations, leave, attendance, payroll and reviews.', pages: [['Overview', ''], ['Employees', 'employee'], ['Leave', 'leave'], ['Payroll', 'payroll'], ['Attendance', 'attendance'], ['Reviews', 'review']], actions: ['leave', 'payroll', 'appraisals'] };
export default function PeoplePage(props) { return <ModuleWorkspace definition={definition} {...props} />; }
