import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  item: ['sku', 'qty', 'reorderAt', 'price', 'cost'],
  po: ['supplier', 'sku', 'qty', 'cost'],
  count: ['sku', 'counted'],
};
const definition = { id: 'inv', name: 'Inventory', summary: 'Stock levels, purchasing, replenishment and cycle counts.', pages: [['Overview', ''], ['Items', 'item'], ['Purchase orders', 'po'], ['Cycle counts', 'count']], actions: ['adjust stock', 'purchase orders', 'cycle counts'] };
export default function InventoryPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Stock items', kinds: ['item', 'record'], note: 'tracked SKUs' },
    { label: 'Purchase orders', kind: 'po', note: 'supplier orders' },
    { label: 'Cycle counts', kind: 'count', note: 'stock checks' },
  ]} />} {...props} />;
}
