import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  vehicle: ['plate', 'odometer', 'lastService', 'serviceEvery'],
  trip: ['plate', 'driver', 'distanceKm'],
  driver: ['name', 'licenseExpiry'],
  fuel: ['plate', 'litres', 'cost', 'odometer'],
  service: ['plate', 'odometer', 'notes'],
};
const definition = { id: 'fleet', name: 'Fleet', summary: 'Vehicles, trips, drivers, fuel and maintenance schedules.', pages: [['Overview', ''], ['Vehicles', 'vehicle'], ['Trips', 'trip'], ['Drivers', 'driver'], ['Fuel', 'fuel'], ['Services', 'service']], actions: ['fuel', 'service due', 'licence checks'] };
export default function FleetPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Vehicles', kind: 'vehicle', note: 'tracked assets' },
    { label: 'Drivers', kind: 'driver', note: 'licensed operators' },
    { label: 'Trips', kind: 'trip', note: 'journey records' },
    { label: 'Fuel entries', kind: 'fuel', note: 'consumption logs' },
    { label: 'Service records', kind: 'service', note: 'maintenance history' },
  ]} />} {...props} />;
}
