import React from 'react';
import ModuleWorkspace from './ModuleWorkspace.jsx';
import ModuleOperations from './ModuleOperations.jsx';
export const fields = {
  invoice: ['client', 'description', 'qty', 'unit'],
  account: ['code', 'name', 'type'],
  journal: ['date', 'memo', 'debitAccount', 'debit', 'creditAccount', 'credit'],
  period: ['month'],
};
const definition = { id: 'fin', name: 'Accounting', summary: 'Invoices, chart of accounts, journals and financial statements.', pages: [['Overview', ''], ['Invoices', 'invoice'], ['Accounts', 'account'], ['Journals', 'journal'], ['Reports', '']], actions: ['trial balance', 'income statement', 'balance sheet'] };
export default function AccountingPage({ state, ...props }) {
  return <ModuleWorkspace definition={definition} state={state} dashboard={<ModuleOperations definition={definition} state={state} metrics={[
    { label: 'Invoices', kind: 'invoice', note: 'billing records' },
    { label: 'Accounts', kind: 'account', note: 'chart of accounts' },
    { label: 'Journal entries', kind: 'journal', note: 'posted transactions' },
    { label: 'Closed periods', kind: 'period', note: 'locked accounting months' },
  ]} />} {...props} />;
}
