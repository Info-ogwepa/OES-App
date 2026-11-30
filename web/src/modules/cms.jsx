import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = { page: ['slug', 'body', 'publishAt'] };
const definition = {
  id: 'cms', name: 'Content', summary: 'Editorial pages, scheduled publishing and revision history.',
  pages: [['Overview', ''], ['Pages', 'page'], ['Scheduled', 'page', 1], ['Published', 'page', 2]],
  actions: ['revisions', 'schedule', 'publish'],
};
export default function ContentPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Content pages', kind: 'record', note: 'editorial records' },
    { label: 'Scheduled', status: 1, note: 'awaiting publication' },
    { label: 'Published', status: 2, note: 'live content' },
  ]} />} {...props} />;
}
