const DEFAULT_LOCALE = 'en';
const DEFAULT_CURRENCY = 'NGN';

function localeOf(organization) {
  return organization?.locale || DEFAULT_LOCALE;
}

export function formatNumber(value, organization) {
  const number = Number(value || 0);
  const locale = localeOf(organization);
  try {
    return new Intl.NumberFormat(locale).format(number);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return new Intl.NumberFormat(DEFAULT_LOCALE).format(number);
  }
}

export function formatMoney(minorUnits, organization) {
  const amount = Number(minorUnits || 0) / 100;
  const locale = localeOf(organization);
  const currency = organization?.currency || DEFAULT_CURRENCY;
  const supportedCurrencies = typeof Intl.supportedValuesOf === 'function'
    ? new Set(Intl.supportedValuesOf('currency'))
    : null;
  const safeCurrency = supportedCurrencies && !supportedCurrencies.has(currency) ? DEFAULT_CURRENCY : currency;
  const options = { style: 'currency', currency: safeCurrency, minimumFractionDigits: 2, maximumFractionDigits: 2 };
  try {
    return new Intl.NumberFormat(locale, options).format(amount);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return new Intl.NumberFormat(DEFAULT_LOCALE, {
      ...options,
      currency: DEFAULT_CURRENCY,
    }).format(amount);
  }
}

export function formatDateTime(value, organization) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value ?? '—');

  const options = { dateStyle: 'medium', timeStyle: 'short' };
  if (organization?.timeZone) options.timeZone = organization.timeZone;
  try {
    return new Intl.DateTimeFormat(localeOf(organization), options).format(date);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return new Intl.DateTimeFormat(DEFAULT_LOCALE, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(date);
  }
}

export function formatDate(value, organization) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value ?? '—');
  try {
    return new Intl.DateTimeFormat(localeOf(organization), {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(date);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return new Intl.DateTimeFormat(DEFAULT_LOCALE, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
  }
}
