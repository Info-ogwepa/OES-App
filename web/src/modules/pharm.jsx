import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  batch: ['drug', 'qty', 'expiry', 'controlled'],
  rx: ['patient', 'drug', 'qty', 'refills'],
};
const definition = { id: 'pharm', name: 'Pharmacy', summary: 'Medicine stock, safe dispensing and expiry monitoring.', pages: [['Overview', ''], ['Batches', 'batch'], ['Prescriptions', 'rx']], actions: ['FEFO', 'dispense'] };
export default function PharmacyPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Medicine batches', kind: 'batch', note: 'stock lots' },
    { label: 'Prescriptions', kind: 'rx', note: 'dispensing orders' },
  ]} />} {...props} />;
}
