import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  bom: ['product', 'sku', 'qty', 'qcRequired'],
  workorder: ['product', 'qty', 'produced'],
  qc: ['workorder', 'passed', 'notes'],
};
const definition = { id: 'mfg', name: 'Manufacturing', summary: 'Bills of materials, work orders, quality gates and yield.', pages: [['Overview', ''], ['BOM', 'bom'], ['Work orders', 'workorder'], ['Quality', 'qc']], actions: ['BOM', 'quality gate', 'yield'] };
export default function ManufacturingPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Bills of materials', kind: 'bom', note: 'product recipes' },
    { label: 'Work orders', kind: 'workorder', note: 'production runs' },
    { label: 'Quality checks', kind: 'qc', note: 'inspection results' },
  ]} />} {...props} />;
}
