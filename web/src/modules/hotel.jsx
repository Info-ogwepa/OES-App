import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  room: ['number', 'type', 'rate', 'housekeeping'],
  reservation: ['room', 'guest', 'checkIn', 'checkOut'],
  rateplan: ['roomType', 'from', 'to', 'rate'],
  charge: ['reservation', 'description', 'qty', 'amount'],
};
const definition = { id: 'hotel', name: 'Hotel', summary: 'Rooms, bookings, seasonal pricing and guest folios.', pages: [['Overview', ''], ['Rooms', 'room'], ['Reservations', 'reservation'], ['Rates', 'rateplan']], actions: ['availability', 'seasonal rates', 'folio charges'] };
export default function HotelPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Rooms', kind: 'room', note: 'room inventory' },
    { label: 'Reservations', kind: 'reservation', note: 'guest bookings' },
    { label: 'Rate plans', kind: 'rateplan', note: 'seasonal pricing' },
    { label: 'Folio charges', kind: 'charge', note: 'guest account lines' },
  ]} />} {...props} />;
}
