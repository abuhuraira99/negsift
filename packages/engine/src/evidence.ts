import { believe, beliefBelow, beliefQuantile } from './stats.ts';
import type { Belief, Mix } from './stats.ts';
import type { ClientSettings, Evidence, Totals } from './types.ts';
import { clickCost, orders } from './totals.ts';
import type { Day } from './dates.ts';

/** What the tool believes about a group of searches before looking at any single one. */
export interface Expectation {
  readonly mix: Mix;
  /** Average orders per click, counting searches that never sell. This is what "normal" means in reasons. */
  readonly rate: number;
  readonly from: Evidence['expectedFrom'];
  /** Average order value in micros, or null when the account reports no sales value. */
  readonly orderValue: number | null;
}

/** Orders' worth of shared history mixed into each search's own average order value. */
const ORDER_VALUE_WEIGHT = 3;

export function blendOrderValue(own: Totals, fallback: number | null): number | null {
  if (own.salesMicros > 0 && own.ordersMilli > 0) {
    const k = orders(own);
    if (fallback === null) return own.salesMicros / k;
    return (own.salesMicros + fallback * ORDER_VALUE_WEIGHT) / (k + ORDER_VALUE_WEIGHT);
  }
  return fallback;
}

/**
 * The most the client can pay for one order.
 * 'break-even' is where an order stops making money; 'target' is the goal agreed with the client.
 * Without a margin the target is the only limit we know, so it stands in for break-even.
 */
export function allowedCostPerOrder(
  settings: ClientSettings,
  orderValue: number | null,
  limit: Evidence['limit'],
  currency: string,
): number | null {
  const { goal, margin } = settings;
  // An amount in dollars says nothing about an account that pays in yen.
  if (goal.kind === 'cpa') return goal.currency === currency ? goal.targetMicros : null;
  if (orderValue === null) return null;
  const target = goal.kind === 'acos' ? goal.target : 1 / goal.target;
  if (limit === 'break-even' && margin !== null) return orderValue * Math.max(margin, target);
  return orderValue * target;
}

export interface Judgement {
  readonly belief: Belief;
  readonly evidence: Evidence;
}

export interface JudgeInput {
  readonly totals: Totals;
  readonly settledClicks: number;
  readonly from: Day;
  readonly to: Day;
  readonly expectation: Expectation;
  readonly settings: ClientSettings;
  readonly limit: Evidence['limit'];
  readonly currency: string;
  /** 'loses': cost per order is above the limit. 'earns': it is below. */
  readonly claim: 'loses' | 'earns';
}

/** Weighs one search, keyword or word pattern against the limit. Null when no limit can be worked out. */
export function judge(input: JudgeInput): Judgement | null {
  const { totals, settledClicks, expectation, settings, limit, claim } = input;
  const orderValue = blendOrderValue(totals, expectation.orderValue);
  const allowed = allowedCostPerOrder(settings, orderValue, limit, input.currency);
  if (allowed === null || allowed <= 0 || totals.clicks === 0) return null;

  const needed = clickCost(totals) / allowed;
  const belief = believe(expectation.mix, orders(totals), settledClicks);
  const below = beliefBelow(belief, needed);
  return {
    belief,
    evidence: {
      from: input.from,
      to: input.to,
      totals,
      settledClicks,
      expectedRate: expectation.rate,
      expectedFrom: expectation.from,
      expectedOrders: expectation.rate * settledClicks,
      neededRate: needed,
      orderValueMicros: orderValue === null ? null : Math.round(orderValue),
      limit: limit === 'break-even' && settings.margin === null ? 'target' : limit,
      allowedCostPerOrderMicros: Math.round(allowed),
      confidence: claim === 'loses' ? below : 1 - below,
      rateLow: beliefQuantile(belief, 0.05),
      rateHigh: beliefQuantile(belief, 0.95),
    },
  };
}

/** How many more clicks without an order would reach the confidence level. Null past 500. */
export function clicksUntilSure(
  mix: Mix,
  settledClicks: number,
  needed: number,
  confidence: number,
): number | null {
  const reached = (extra: number): boolean =>
    beliefBelow(believe(mix, 0, settledClicks + extra), needed) >= confidence;
  if (reached(0)) return 0;
  if (!reached(500)) return null;
  let low = 0;
  let high = 500;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (reached(mid)) high = mid;
    else low = mid;
  }
  return high;
}
