import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  property: ['address', 'rent'],
  lease: ['property', 'tenant', 'start', 'end', 'rent'],
  maintenance: ['property', 'issue', 'priority'],
  rent: ['lease', 'month', 'amount', 'dueDate'],
};
const definition = { id: 're', name: 'Real Estate', summary: 'Properties, tenant leases, maintenance and rent collection.', pages: [['Overview', ''], ['Properties', 'property'], ['Leases', 'lease'], ['Maintenance', 'maintenance'], ['Rent', 'rent']], actions: ['rent run', 'arrears'] };
export default function RealEstatePage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Properties', kind: 'property', note: 'managed assets' },
    { label: 'Leases', kind: 'lease', note: 'tenant agreements' },
    { label: 'Maintenance', kind: 'maintenance', note: 'service requests' },
    { label: 'Rent records', kind: 'rent', note: 'monthly charges' },
  ]} />} {...props} />;
}
