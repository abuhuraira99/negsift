import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  betaI,
  deadProbability,
  fitMix,
  fromEpochDay,
  gammaP,
  isDay,
  lnGamma,
  probBelow,
  probHigher,
  quantile,
  spanDays,
  toEpochDay,
  weekStart,
} from '../src/index.ts';

describe('distributions', () => {
  it('matches closed forms', () => {
    expect(lnGamma(5)).toBeCloseTo(Math.log(24), 10);
    expect(lnGamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 10);
    // P(1, x) is the exponential distribution.
    for (const x of [0.01, 0.5, 1, 3, 20]) expect(gammaP(1, x)).toBeCloseTo(1 - Math.exp(-x), 12);
    // P(0.5, x) is erf(sqrt(x)); erf(1) = 0.8427007929497149.
    expect(gammaP(0.5, 1)).toBeCloseTo(0.8427007929497149, 10);
    // Poisson tail: P(3, 2) = 1 - e^-2 (1 + 2 + 2).
    expect(gammaP(3, 2)).toBeCloseTo(1 - Math.exp(-2) * 5, 12);
    // I_x(2, 3) = 6x^2 - 8x^3 + 3x^4.
    expect(betaI(2, 3, 0.4)).toBeCloseTo(6 * 0.16 - 8 * 0.064 + 3 * 0.0256, 12);
    expect(betaI(1, 1, 0.3)).toBeCloseTo(0.3, 12);
  });

  const shape = fc.double({ min: 0.05, max: 500, noNaN: true });
  const rate = fc.double({ min: 0.5, max: 5000, noNaN: true });

  it('stays between 0 and 1 and never goes down as x goes up', () => {
    fc.assert(
      fc.property(shape, rate, fc.double({ min: 0, max: 2, noNaN: true }), (a, b, x) => {
        const low = probBelow({ shape: a, rate: b }, x);
        const high = probBelow({ shape: a, rate: b }, x * 1.1 + 1e-6);
        expect(low).toBeGreaterThanOrEqual(0);
        expect(high).toBeLessThanOrEqual(1);
        expect(high).toBeGreaterThanOrEqual(low - 1e-9);
      }),
    );
  });

  it('gives quantiles that undo the distribution', () => {
    const shape = fc.double({ min: 0.5, max: 500, noNaN: true });
    fc.assert(
      fc.property(shape, rate, fc.double({ min: 0.02, max: 0.98, noNaN: true }), (a, b, p) => {
        expect(probBelow({ shape: a, rate: b }, quantile({ shape: a, rate: b }, p))).toBeCloseTo(
          p,
          5,
        );
      }),
    );
  });

  it('compares two rates consistently in both directions', () => {
    fc.assert(
      fc.property(shape, rate, shape, rate, (a, b, c, d) => {
        const x = { shape: a, rate: b };
        const y = { shape: c, rate: d };
        expect(probHigher(x, y) + probHigher(y, x)).toBeCloseTo(1, 7);
      }),
    );
    expect(probHigher({ shape: 4, rate: 50 }, { shape: 4, rate: 50 })).toBeCloseTo(0.5, 10);
  });
});

describe('fitMix', () => {
  it('gives similar searches a heavy prior and mixed searches a light one', () => {
    const alike = Array.from({ length: 200 }, () => ({ clicks: 100, orders: 10 }));
    const mixed = Array.from({ length: 200 }, (_, i) => ({ clicks: 100, orders: i % 2 ? 30 : 2 }));
    expect(fitMix(alike).weight).toBeGreaterThan(90);
    expect(fitMix(mixed).weight).toBeLessThan(30);
  });

  it('separates searches that never sell from searches that sell slowly', () => {
    const data = Array.from({ length: 300 }, (_, i) => ({
      clicks: 80,
      orders: i % 3 ? 6 + (i % 5) : 0,
    }));
    const mix = fitMix(data);
    expect(mix.dead).toBeCloseTo(1 / 3, 1);
    expect(mix.rate).toBeCloseTo(0.1, 2);
    expect(deadProbability(mix, 0, 80)).toBeGreaterThan(0.99);
    expect(deadProbability(mix, 0, 2)).toBeLessThan(0.45);
    expect(deadProbability(mix, 1, 80)).toBe(0);
  });

  it('falls back when there is too little history', () => {
    expect(fitMix([{ clicks: 5, orders: 1 }]).weight).toBe(20);
  });
});

describe('days', () => {
  it('agrees with the built-in calendar for every day from 1999 to 2040', () => {
    const start = Date.UTC(1999, 0, 1) / 86_400_000;
    for (let i = 0; i < 15_340; i++) {
      const iso = new Date((start + i) * 86_400_000).toISOString().slice(0, 10);
      expect(toEpochDay(iso)).toBe(start + i);
      expect(fromEpochDay(start + i)).toBe(iso);
    }
  });

  it('rejects days that do not exist', () => {
    expect(isDay('2027-02-29')).toBe(false);
    expect(isDay('2028-02-29')).toBe(true);
    expect(isDay('2027-13-01')).toBe(false);
    expect(isDay('4 Jan 2027')).toBe(false);
  });

  it('counts spans and finds Mondays', () => {
    expect(spanDays('2026-12-28', '2027-01-03')).toBe(7);
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
    expect(weekStart('2027-01-03')).toBe('2026-12-28');
    expect(weekStart('2027-01-04')).toBe('2027-01-04');
  });
});
