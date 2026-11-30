import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  event: ['name', 'capacity', 'price', 'start', 'end'],
  ticket: ['event', 'holder', 'total'],
};
const definition = { id: 'evt', name: 'Events', summary: 'Event planning, ticketing, capacity and check-in.', pages: [['Overview', ''], ['Events', 'event'], ['Tickets', 'ticket']], actions: ['ticket check-in'] };
export default function EventsPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Events', kind: 'event', note: 'scheduled occasions' },
    { label: 'Tickets', kind: 'ticket', note: 'admission records' },
  ]} />} {...props} />;
}
