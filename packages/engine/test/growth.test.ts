import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  checkMeta,
  DEFAULT_SETTINGS,
  explainChange,
  pace,
  productProfit,
  scoreCampaign,
  shopWeeks,
} from '../src/index.ts';
import type { ExtraOf, MetaRow, Numbers } from '../src/index.ts';

const n = (clicks: number, cost: number, orders: number, sales = orders * 40): Numbers => ({
  clicks,
  costMicros: Math.round(cost * 1e6),
  ordersMilli: orders * 1000,
  salesMicros: Math.round(sales * 1e6),
});

describe('why ACOS changed', () => {
  it('finds the dearer click behind a rise from 28% to 45%', () => {
    const change = explainChange([
      { campaign: 'Storage', before: n(1000, 1120, 100), after: n(1000, 1800, 100) },
    ]);
    expect(change?.acosBefore).toBeCloseTo(0.28);
    expect(change?.acosAfter).toBeCloseTo(0.45);
    expect(change?.causes[0]).toMatchObject({ id: 'click', sure: true });
    expect(change?.causes[0]?.points).toBeCloseTo(0.17);
    // 1,800 spent for sales that used to take 1,120.
    expect(change?.campaigns[0]).toEqual({ campaign: 'Storage', extraMicros: 680_000_000 });
  });
  it('splits any change into parts that add up to it', () => {
    const side = fc.record({
      clicks: fc.integer({ min: 10, max: 100_000 }),
      costMicros: fc.integer({ min: 1e6, max: 1e11 }),
      ordersMilli: fc.integer({ min: 1000, max: 1e7 }),
      salesMicros: fc.integer({ min: 1e6, max: 1e12 }),
    });
    fc.assert(
      fc.property(side, side, (before, after) => {
        const c = explainChange([{ campaign: 'a', before, after }]);
        const parts = c?.causes.reduce((sum, x) => sum + x.points, 0) ?? NaN;
        const whole = (c?.acosAfter ?? 0) - (c?.acosBefore ?? 0);
        expect(Math.abs(parts - whole)).toBeLessThan(1e-6 * Math.max(1, Math.abs(whole)));
      }),
    );
  });
  it('says when a fall in orders may be chance, and stays quiet without sales', () => {
    const few = explainChange([{ campaign: 'a', before: n(100, 50, 10), after: n(100, 50, 8) }]);
    expect(few?.causes.find((c) => c.id === 'rate')?.sure).toBe(false);
    const many = explainChange([
      { campaign: 'a', before: n(10_000, 5000, 1000), after: n(10_000, 5000, 800) },
    ]);
    expect(many?.causes.find((c) => c.id === 'rate')?.sure).toBe(true);
    expect(explainChange([{ campaign: 'a', before: n(10, 5, 0), after: n(10, 5, 1) }])).toBeNull();
  });
});

describe('the scorecard', () => {
  const settings = { ...DEFAULT_SETTINGS, brandTerms: ['Harborline'] }; // 30% ACOS
  const whole = n(5000, 5000, 420);
  const step = (name: string, x: Numbers): string => scoreCampaign(name, x, whole, settings).step;
  it('gives each campaign one step', () => {
    expect(step('Beds', n(1000, 800, 100))).toBe('raise');
    expect(step('Beds', n(4000, 4000, 400))).toBe('hold');
    // Just under the target on few orders: too early to call.
    expect(step('Beds', n(1000, 1100, 100))).toBe('wait');
    expect(step('Beds', n(1000, 1700, 90))).toBe('lower');
    expect(step('Beds', n(1000, 1700, 40))).toBe('stop');
    expect(step('Beds', n(400, 500, 0))).toBe('stop');
    expect(step('Beds', n(12, 15, 0))).toBe('wait');
  });
  it('never asks for more money on the brand name', () => {
    expect(step('SP | Brand', n(1000, 300, 200))).toBe('hold');
    expect(step('Harborline exact', n(1000, 300, 200))).toBe('hold');
  });
  it('uses the target of the campaign itself', () => {
    const launch = { ...settings, campaignTargets: [{ contains: 'Launch', target: 0.8 }] };
    expect(scoreCampaign('Launch beds', n(1000, 1700, 90), whole, launch).step).not.toBe('lower');
  });
});

it('sees early that a month will end over its budget', () => {
  expect(pace(600e6, 1000e6, 40e6, 15)).toMatchObject({
    state: 'over',
    endMicros: 1200e6,
    perDayMicros: 26_666_667,
  });
  expect(pace(600e6, 1000e6, 26e6, 15).state).toBe('fine');
  expect(pace(200e6, 1000e6, 10e6, 15).state).toBe('under');
  expect(pace(1100e6, 1000e6, 10e6, 0)).toMatchObject({ state: 'over', perDayMicros: 0 });
});

it('finds the product that meets the ad target and still loses money', () => {
  const ads = [
    { campaign: 'a', product: 'b0thin', ...n(1000, 1000, 100) }, // 25% ACOS, under the 30% target
    { campaign: 'a', product: 'B0GOOD', ...n(1000, 1000, 100) },
    { campaign: 'a', product: 'B0NEW', ...n(10, 10, 1) },
  ];
  const cost = (product: string, unit: number) => ({
    product,
    costMicros: unit * 1e6,
    feesMicros: 6e6,
    priceMicros: 40e6,
  });
  const profit = productProfit(ads, [cost('B0THIN', 28), cost('B0GOOD', 10)], DEFAULT_SETTINGS);
  expect(profit.unknown).toEqual(['B0NEW']);
  // 4,000 of sales, 3,400 for goods and fees, 1,000 of ads.
  expect(profit.products[0]).toMatchObject({
    product: 'B0THIN',
    leftMicros: -400e6,
    verdict: 'loses',
    hidden: true,
  });
  expect(profit.products[0]?.breakEven).toBeCloseTo(0.15);
  expect(profit.products[1]).toMatchObject({
    product: 'B0GOOD',
    leftMicros: 1400e6,
    hidden: false,
  });
});

const meta = (rows: MetaRow[]): ExtraOf<'meta'> => ({
  kind: 'meta',
  from: rows[0]?.day ?? null,
  to: rows.at(-1)?.day ?? null,
  currency: 'USD',
  rows,
});
const ad = (d: number, name: string, clicks: number): MetaRow => ({
  day: addDays('2026-11-02', d),
  campaign: 'Tea',
  ad: name,
  impressions: 5000,
  clicks,
  costMicros: clicks * 300_000,
  ordersMilli: 3000,
  salesMicros: 120e6,
});

it('notices a tired Meta ad, and leaves a steady one alone', () => {
  const rows = Array.from({ length: 28 }, (_, d) => [
    ad(d, 'Tired', d < 14 ? 90 : 45),
    ad(d, 'Steady', 80 + (d % 3)),
  ]).flat();
  const { findings } = checkMeta(meta(rows), DEFAULT_SETTINGS, 'USD');
  expect(findings.map((f) => f.title)).toEqual(['"Tired" is wearing out']);
  expect(findings[0]?.detail).toContain('since 16 Nov');
});

it('counts new buyers once the export is old enough, and only compares weeks that Meta covers', () => {
  const orders = Array.from({ length: 13 }, (_, w) => ({
    id: String(w),
    day: addDays('2026-10-05', w * 7),
    totalMicros: 50e6,
    goodsMicros: 40e6,
    refundedMicros: 0,
    cancelled: false,
    offline: false,
    first: w % 2 === 0,
  }));
  const shop = { kind: 'orders' as const, from: null, to: null, currency: 'USD', rows: orders };
  const spend = orders.map((o) => ({ week: o.day, micros: 10e6 }));
  const alone = shopWeeks(shop, spend);
  expect(alone).toHaveLength(13);
  expect(alone[0]?.newBuyers).toBeNull();
  expect(alone.at(-1)?.newBuyers).toBe(1);
  const days = Array.from({ length: 14 }, (_, d) => ({
    ...ad(0, 'x', 10),
    day: addDays('2026-12-14', d),
  }));
  const both = shopWeeks(shop, spend, meta(days));
  expect(both.map((w) => w.week)).toEqual(['2026-12-14', '2026-12-21']);
  expect(both[0]).toMatchObject({ adMicros: 31e6, metaMicros: 21e6 });
});
