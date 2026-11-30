import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  member: ['email', 'tier', 'totalGiven'],
  donation: ['member', 'amount', 'fund', 'month'],
  pledge: ['member', 'amount', 'fund'],
  group: ['name'],
};
const definition = { id: 'mem', name: 'Membership', summary: 'Member relationships, donations, pledges and groups.', pages: [['Overview', ''], ['Members', 'member'], ['Donations', 'donation'], ['Pledges', 'pledge'], ['Groups', 'group']], actions: ['pledges', 'giving tiers'] };
export default function MembershipPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Members', kind: 'member', note: 'membership accounts' },
    { label: 'Donations', kind: 'donation', note: 'giving transactions' },
    { label: 'Pledges', kind: 'pledge', note: 'recurring commitments' },
    { label: 'Groups', kind: 'group', note: 'member communities' },
  ]} />} {...props} />;
}
