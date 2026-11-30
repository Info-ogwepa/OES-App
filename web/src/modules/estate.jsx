import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  unit: ['number', 'type', 'levyPlan'],
  resident: ['name', 'email', 'unit', 'vehicles'],
  levyplan: ['name', 'amount', 'frequency'],
  visitor: ['unit', 'visitorName', 'vehiclePlate', 'expectedAt', 'purpose'],
  request: ['unit', 'category', 'description', 'priority'],
  amenity: ['name', 'capacity', 'feePerHour'],
  booking: ['amenity', 'unit', 'start', 'end', 'guests'],
  notice: ['body'],
  poll: ['question', 'options', 'closesAt'],
  vote: ['poll', 'option'],
  meter: ['unit', 'type', 'number'],
  reading: ['meter', 'value'],
  incident: ['type', 'location', 'description', 'severity'],
  vendor: ['name', 'category', 'phone', 'insuranceExpiry'],
  expense: ['category', 'amount', 'description', 'date', 'vendor'],
  levy: ['unit', 'period', 'description', 'amount', 'dueDate'],
  blacklist: ['name', 'plate', 'reason'],
};
const definition = { id: 'estate', name: 'Estate Management', summary: 'Residents, facilities, visitor access, service charges and estate finance.', pages: [['Overview', ''], ['Units', 'unit'], ['Residents', 'resident'], ['Visitors', 'visitor'], ['Requests', 'request'], ['Amenities', 'amenity'], ['Ledger', ''], ['Incidents', 'incident'], ['Vendors', 'vendor'], ['Finance', '']], actions: ['levies', 'gate', 'utilities', 'ledger', 'polls'] };
export default function EstatePage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Units', kind: 'unit', note: 'residential units' },
    { label: 'Residents', kind: 'resident', note: 'registered occupants' },
    { label: 'Service charges', kind: 'levy', note: 'estate billing records' },
    { label: 'Visitors', kind: 'visitor', note: 'guest access passes' },
    { label: 'Maintenance requests', kind: 'request', note: 'service work queue' },
  ]} />} {...props} />;
}
