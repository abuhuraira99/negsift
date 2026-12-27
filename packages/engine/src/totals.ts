import type { Fact, Totals } from './types.ts';

export const MILLI = 1000;

export const emptyTotals = (): Totals => ({
  impressions: 0,
  clicks: 0,
  costMicros: 0,
  ordersMilli: 0,
  salesMicros: 0,
});

export function addTo(target: Totals, item: Totals | Fact): void {
  target.impressions += item.impressions;
  target.clicks += item.clicks;
  target.costMicros += item.costMicros;
  target.ordersMilli += item.ordersMilli;
  target.salesMicros += item.salesMicros;
}

export function sumTotals(items: Iterable<Totals>): Totals {
  const out = emptyTotals();
  for (const item of items) addTo(out, item);
  return out;
}

/** Ad spend as a share of ad sales. Null when nothing sold, because the ratio doesn't exist. */
export const acos = (t: Totals): number | null =>
  t.salesMicros > 0 ? t.costMicros / t.salesMicros : null;

export const roas = (t: Totals): number | null =>
  t.costMicros > 0 ? t.salesMicros / t.costMicros : null;

export const orders = (t: Totals): number => t.ordersMilli / MILLI;

export const clickCost = (t: Totals): number => (t.clicks > 0 ? t.costMicros / t.clicks : 0);
