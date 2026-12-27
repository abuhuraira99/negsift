import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  add,
  CurrencyMismatchError,
  formatMoney,
  money,
  roundToMinor,
  subtract,
  sum,
  sumByCurrency,
  toDecimal,
} from '../src/index.ts';

const micros = fc.integer({ min: -(10 ** 13), max: 10 ** 13 });

describe('money', () => {
  it('refuses to add two currencies', () => {
    expect(() => add(money(1, 'USD'), money(1, 'GBP'))).toThrow(CurrencyMismatchError);
    expect(() => subtract(money(1, 'USD'), money(1, 'GBP'))).toThrow(CurrencyMismatchError);
    expect(() => sum([money(1, 'EUR')], 'USD')).toThrow(CurrencyMismatchError);
  });

  it('refuses fractions of a micro, unsafe numbers and bad codes', () => {
    expect(() => money(0.5, 'USD')).toThrow(RangeError);
    expect(() => money(Number.MAX_SAFE_INTEGER + 1, 'USD')).toThrow(RangeError);
    expect(() => money(NaN, 'USD')).toThrow(RangeError);
    expect(() => money(1, 'usd')).toThrow(RangeError);
  });

  it('gives the same sum in any order', () => {
    fc.assert(
      fc.property(fc.array(micros, { maxLength: 50 }), (values) => {
        const items = values.map((v) => money(v, 'USD'));
        expect(sum(items, 'USD')).toEqual(sum(items.toReversed(), 'USD'));
        expect(sum(items, 'USD').micros).toBe(values.reduce((a, b) => a + b, 0) || 0);
      }),
    );
  });

  it('keeps currencies apart when totalling a mixed list', () => {
    const totals = sumByCurrency([money(5, 'USD'), money(7, 'GBP'), money(2, 'USD')]);
    expect(totals.get('USD')?.micros).toBe(7);
    expect(totals.get('GBP')?.micros).toBe(7);
  });

  it('writes the decimals each currency uses', () => {
    expect(toDecimal(money(12_400_000, 'USD'))).toBe('12.40');
    expect(toDecimal(money(5_000, 'USD'))).toBe('0.01');
    expect(toDecimal(money(-1_005_000, 'USD'))).toBe('-1.01');
    expect(toDecimal(money(1_234_000_000, 'JPY'))).toBe('1234');
    expect(toDecimal(money(1_234_500, 'KWD'))).toBe('1.235');
    expect(toDecimal(money(-1_000, 'USD'))).toBe('0.00');
  });

  it('never moves an amount by more than half the smallest unit', () => {
    fc.assert(
      fc.property(micros, (v) => {
        expect(Math.abs(roundToMinor(money(v, 'USD')).micros - v)).toBeLessThanOrEqual(5_000);
        expect(Number(toDecimal(money(v, 'USD')))).toBeCloseTo(v / 1e6, 1);
      }),
    );
  });

  it('shows the currency to people', () => {
    expect(formatMoney(money(12_400_000, 'USD'))).toBe('$12.40');
    expect(formatMoney(money(12_400_000, 'CAD'))).toBe('CA$12.40');
    expect(formatMoney(money(1_234_000_000, 'GBP'), { whole: true })).toBe('£1,234');
  });
});
