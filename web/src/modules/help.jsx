import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  ticket: ['priority', 'subject', 'detail'],
  article: ['title', 'body', 'tags'],
};
const definition = { id: 'help', name: 'Helpdesk', summary: 'Support tickets, service levels and searchable knowledge.', pages: [['Overview', ''], ['Tickets', 'ticket'], ['Knowledge base', 'article']], actions: ['SLA', 'suggest articles'] };
export default function HelpdeskPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Support tickets', kind: 'record', note: 'customer requests' },
    { label: 'Knowledge articles', kind: 'article', note: 'self-service content' },
  ]} />} {...props} />;
}
