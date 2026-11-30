import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
export const fields = {
  order: ['table', 'item', 'qty', 'price'],
  menuitem: ['name', 'price', 'sku', 'recipeQty'],
};
import ModuleOperations from './ModuleOperations.jsx';
const definition = { id: 'rest', name: 'Restaurant', summary: 'Dining tables, menus, kitchen orders and bill settlement.', pages: [['Overview', ''], ['Tables', 'order'], ['Menu', 'menuitem'], ['Orders', 'order']], actions: ['tables', 'menu', 'bill split'] };
export default function RestaurantPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Open orders', kind: 'record', note: 'orders in service' },
    { label: 'Menu items', kind: 'menuitem', note: 'available items' },
  ]} />} {...props} />;
}
