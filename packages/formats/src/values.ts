/** Turns the text in report cells into numbers and days, whatever the exporter's locale. */

export type DecimalMark = '.' | ',';
export type DateOrder = 'ymd' | 'mdy' | 'dmy';

const EMPTY = new Set([
  '',
  '-',
  '--',
  '—',
  '–',
  'n/a',
  'na',
  'null',
  'none',
  'nan',
  '#n/a',
  '∞',
  'inf',
]);

export const isEmptyCell = (text: string): boolean => EMPTY.has(text.trim().toLowerCase());

/**
 * Keeps digits, signs and separators. Drops currency signs, codes, spaces and quote-style grouping.
 * Words go first, together with their full stop: the dot in "Rs.8707.78" is not a decimal mark.
 */
const strip = (text: string): string =>
  text
    .replace(/\p{L}{2,}\.?/gu, '')
    .replace(/[\u00a0\u202f\u2009\s'’]/g, '')
    .replace(/\u2212/g, '-')
    .replace(/[^\d.,()+\-%<>eE]/g, '');

/**
 * Finds the decimal mark a file uses. "1.234,56" and "3,5" can only be one thing;
 * "1,234" could be either and is no evidence. Returns null when nothing settles it.
 */
export function inferDecimalMark(samples: Iterable<string>): DecimalMark | null {
  let comma = 0;
  let dot = 0;
  for (const sample of samples) {
    const text = strip(sample).replace(/[^\d.,]/g, '');
    const lastDot = text.lastIndexOf('.');
    const lastComma = text.lastIndexOf(',');
    if (lastDot < 0 && lastComma < 0) continue;
    if (lastDot >= 0 && lastComma >= 0) {
      if (lastDot > lastComma) dot++;
      else comma++;
      continue;
    }
    const mark = lastDot >= 0 ? '.' : ',';
    const parts = text.split(mark);
    const tail = parts.at(-1) ?? '';
    if (parts.length > 2) {
      // Repeated marks can only be grouping.
      if (mark === '.') comma++;
      else dot++;
    } else if (tail.length !== 3 || (parts[0] ?? '').length > 3 || parts[0] === '0') {
      if (mark === '.') dot++;
      else comma++;
    }
  }
  if (comma === 0 && dot === 0) return null;
  return comma > dot ? ',' : '.';
}

/** Decimal text to a whole number of 10^-places, without going through binary fractions. */
function scale(digits: string, places: number): number {
  const [mantissa = '', exponent] = digits.toLowerCase().split('e');
  if (exponent !== undefined) return Math.round(Number(digits) * 10 ** places);
  const [whole = '0', fraction = ''] = mantissa.split('.');
  const kept = fraction.slice(0, places).padEnd(places, '0');
  let value = Number(`${whole || '0'}${kept}`);
  if ((fraction.charCodeAt(places) || 0) >= 53) value += 1;
  return value;
}

/**
 * A number scaled to a whole number of 10^-places, or null when the text isn't one.
 * parseScaled('$1,234.56', '.', 6) is 1234560000.
 */
export function parseScaled(text: string, mark: DecimalMark, places: number): number | null {
  if (isEmptyCell(text)) return 0;
  let clean = strip(text).replace(/%$/, '');
  if (clean.startsWith('<') || clean.startsWith('>')) return null;
  // Letters that survive are only an exponent, so words such as "free" have to be caught first.
  if (/\p{L}{4,}/u.test(text)) return null;
  let negative = false;
  if (clean.startsWith('(') && clean.endsWith(')')) {
    negative = true;
    clean = clean.slice(1, -1);
  }
  if (clean.startsWith('-') || clean.startsWith('+')) {
    negative = clean.startsWith('-') ? !negative : negative;
    clean = clean.slice(1);
  } else if (clean.endsWith('-')) {
    negative = !negative;
    clean = clean.slice(0, -1);
  }
  const grouping = mark === '.' ? ',' : '.';
  // "3,50" read with a decimal point would silently become 350. Real grouping ends in three digits.
  const groups = (clean.split(mark)[0] ?? '').split(grouping);
  if (
    groups.length > 1 &&
    !(
      groups.at(-1)?.length === 3 &&
      groups.slice(1, -1).every((g) => g.length === 2 || g.length === 3) &&
      (groups[0]?.length ?? 0) >= 1 &&
      (groups[0]?.length ?? 9) <= 3
    )
  )
    return null;
  if ((clean.split(mark)[1] ?? '').includes(grouping)) return null;
  const normal = clean.split(grouping).join('').replace(mark, '.');
  if (!/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(normal)) return null;
  const value = scale(normal, places);
  if (!Number.isSafeInteger(value)) return null;
  return negative && value !== 0 ? -value : value;
}

const SIGNS: readonly (readonly [string, string])[] = [
  ['US$', 'USD'],
  ['CA$', 'CAD'],
  ['C$', 'CAD'],
  ['A$', 'AUD'],
  ['AU$', 'AUD'],
  ['MX$', 'MXN'],
  ['S$', 'SGD'],
  ['R$', 'BRL'],
  ['£', 'GBP'],
  ['€', 'EUR'],
  ['₹', 'INR'],
  ['zł', 'PLN'],
  ['₺', 'TRY'],
  ['¥', 'JPY'],
  ['￥', 'JPY'],
];

/** The currency written in a cell, if it is unambiguous. A bare "$" is not: several countries use it. */
export function currencyIn(text: string): string | null {
  const code =
    /(?:^|[^A-Za-z])(USD|CAD|AUD|GBP|EUR|INR|JPY|MXN|BRL|SGD|PLN|SEK|TRY|AED|SAR|EGP|ZAR|NZD|CHF|DKK|NOK)(?:$|[^A-Za-z])/.exec(
      text,
    )?.[1];
  if (code) return code;
  for (const [sign, currency] of SIGNS) if (text.includes(sign)) return currency;
  return null;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const iso = (y: number, m: number, d: number): string | null => {
  const year = y < 100 ? 2000 + y : y;
  if (year < 2000 || year > 2100 || m < 1 || m > 12 || d < 1) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const length = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] ?? 0;
  if (d > length) return null;
  return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/** Whether "03/04/2027" means March or April. Null when every date in the file could be read both ways. */
export function inferDateOrder(samples: Iterable<string>): DateOrder | null {
  let seen = false;
  for (const sample of samples) {
    const text = sample.trim();
    if (/^\d{4}[-/.]\d/.test(text) || /^\d{8}$/.test(text)) return 'ymd';
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(text);
    if (!m) continue;
    seen = true;
    if (Number(m[1]) > 12) return 'dmy';
    if (Number(m[2]) > 12) return 'mdy';
  }
  return seen ? null : 'ymd';
}

export function parseDay(text: string, order: DateOrder): string | null {
  const t = text.trim().replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, '');
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(t);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/.exec(t);
  if (m)
    return iso(Number(m[3]), MONTHS[(m[1] ?? '').slice(0, 3).toLowerCase()] ?? 0, Number(m[2]));
  m = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]([A-Za-z]{3,9})\.?[\s,-]+(\d{2,4})/.exec(t);
  if (m)
    return iso(Number(m[3]), MONTHS[(m[2] ?? '').slice(0, 3).toLowerCase()] ?? 0, Number(m[1]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[\s,].*)?$/.exec(t);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return order === 'dmy' ? iso(Number(m[3]), b, a) : iso(Number(m[3]), a, b);
  }
  return null;
}
