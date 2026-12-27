/**
 * Money is a whole number of micros (one millionth of a currency unit) plus an ISO 4217 code.
 * Ad platforms report bids and costs at up to micro precision, and integers never drift when summed.
 */
export interface Money {
  readonly micros: number;
  readonly currency: string;
}

export const MICROS = 1_000_000;

const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'PYG', 'UGX', 'XAF', 'XOF']);
const THREE_DECIMAL = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

export class CurrencyMismatchError extends Error {
  constructor(a: string, b: string) {
    super(`Cannot combine ${a} with ${b}`);
    this.name = 'CurrencyMismatchError';
  }
}

export function minorDigits(currency: string): number {
  if (ZERO_DECIMAL.has(currency)) return 0;
  if (THREE_DECIMAL.has(currency)) return 3;
  return 2;
}

function assertInteger(micros: number): void {
  if (!Number.isSafeInteger(micros)) {
    throw new RangeError(`Money must be a safe whole number of micros, got ${micros}`);
  }
}

export function money(micros: number, currency: string): Money {
  assertInteger(micros);
  if (!/^[A-Z]{3}$/.test(currency)) throw new RangeError(`Not a currency code: "${currency}"`);
  return { micros: micros === 0 ? 0 : micros, currency };
}

export function add(a: Money, b: Money): Money {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
  return money(a.micros + b.micros, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
  return money(a.micros - b.micros, a.currency);
}

export function sum(items: Iterable<Money>, currency: string): Money {
  let total = money(0, currency);
  for (const item of items) total = add(total, item);
  return total;
}

/** Totals per currency. The only way to "add" amounts that may be in different currencies. */
export function sumByCurrency(items: Iterable<Money>): Map<string, Money> {
  const totals = new Map<string, Money>();
  for (const item of items) {
    const current = totals.get(item.currency);
    totals.set(item.currency, current ? add(current, item) : item);
  }
  return totals;
}

/** Rounds to the smallest unit the currency can be charged in. Halves round away from zero. */
export function roundToMinor(amount: Money): Money {
  const step = 10 ** (6 - minorDigits(amount.currency));
  const sign = amount.micros < 0 ? -1 : 1;
  return money(sign * Math.round(Math.abs(amount.micros) / step) * step, amount.currency);
}

/** Plain decimal text such as "12.40", for files. Uses integer arithmetic only. */
export function toDecimal(amount: Money): string {
  const digits = minorDigits(amount.currency);
  const step = 10 ** (6 - digits);
  const rounded = roundToMinor(amount).micros;
  const units = Math.abs(rounded) / step;
  const text = String(units).padStart(digits + 1, '0');
  const whole = digits === 0 ? text : text.slice(0, -digits);
  const fraction = digits === 0 ? '' : `.${text.slice(-digits)}`;
  return `${rounded < 0 ? '-' : ''}${whole}${fraction}`;
}

const formatters = new Map<string, Intl.NumberFormat>();

/** Text for people, such as "$12.40". Always shows the currency. */
export function formatMoney(amount: Money, options: { whole?: boolean } = {}): string {
  const digits = options.whole ? 0 : minorDigits(amount.currency);
  const key = `${amount.currency}:${digits}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: amount.currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    formatters.set(key, formatter);
  }
  return formatter.format(amount.micros / MICROS);
}
