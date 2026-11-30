import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, formatDateTime, formatMoney, formatNumber } from '../src/modules/formatters.js';

test('organization locale, currency and time zone apply to shared display values', () => {
  const organization = { locale: 'en-GB', currency: 'GBP', timeZone: 'Europe/London' };
  assert.equal(formatNumber(1234567, organization), '1,234,567');
  assert.equal(formatMoney(125050, organization), '£1,250.50');
  assert.equal(formatDate('2026-11-30', organization), '30 Nov 2026');
  assert.match(formatDateTime('2026-11-30T12:00:00.000Z', organization), /30 Nov 2026/);
});

test('invalid saved locale, currency and time zone fall back safely', () => {
  const organization = { locale: 'invalid-locale', currency: 'BAD', timeZone: 'Not/A_Timezone' };
  assert.equal(formatNumber(1234, organization), '1,234');
  assert.match(formatMoney(100, organization), /NGN/);
  assert.match(formatDateTime('2026-11-30T12:00:00.000Z', organization), /Nov 30, 2026/);
});

test('invalid date input remains visible rather than disappearing', () => {
  assert.equal(formatDateTime('not-a-date'), 'not-a-date');
});
