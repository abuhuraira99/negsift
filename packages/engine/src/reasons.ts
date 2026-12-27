import { formatMoney, money, roundToMinor } from './money.ts';
import type { ClientSettings, Evidence, Totals } from './types.ts';
import { acos, orders } from './totals.ts';

/** One plain sentence per suggestion. Every number in it comes from the evidence. */

const cash = (micros: number, currency: string): string =>
  formatMoney(roundToMinor(money(Math.round(micros), currency)));

export const percent = (share: number, digits = 0): string => `${(share * 100).toFixed(digits)}%`;

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

export function orderText(t: Totals): string {
  const n = orders(t);
  if (n === 0) return 'no orders';
  return plural(Math.round(n * 100) / 100, 'order');
}

/** Percentages near the ends would round to certainty, which the tool never has. */
export function confidenceText(p: number): string {
  if (p > 0.99) return 'over 99%';
  if (p < 0.01) return 'under 1%';
  return percent(p);
}

const expected = (n: number): string => (n < 10 ? n.toFixed(1) : String(Math.round(n)));

/** The client's limit in the client's own terms. */
export function limitText(settings: ClientSettings, evidence: Evidence, currency: string): string {
  if (evidence.limit === 'twice-target') {
    const { goal } = settings;
    const limit =
      goal.kind === 'cpa'
        ? `${cash(goal.targetMicros, currency)} per order`
        : goal.kind === 'acos'
          ? `${percent(goal.target)} target ACOS`
          : `${goal.target.toFixed(1)}x target ROAS`;
    return `${limit} (blocked only past twice the target, as no margin is set)`;
  }
  if (settings.goal.kind === 'cpa') {
    return `${cash(evidence.allowedCostPerOrderMicros, currency)} ${evidence.limit === 'break-even' ? 'break-even' : 'target'} per order`;
  }
  if (evidence.limit === 'break-even' && settings.margin !== null) {
    const target = settings.goal.kind === 'acos' ? settings.goal.target : 1 / settings.goal.target;
    return `${percent(Math.max(settings.margin, target))} break-even`;
  }
  return settings.goal.kind === 'acos'
    ? `${percent(settings.goal.target)} target ACOS`
    : `${settings.goal.target.toFixed(1)}x target ROAS`;
}

export function resultText(settings: ClientSettings, t: Totals, currency: string): string {
  if (settings.goal.kind === 'cpa') {
    return t.ordersMilli > 0
      ? `${cash(t.costMicros / orders(t), currency)} per order`
      : 'no orders';
  }
  const a = acos(t);
  if (a === null) return 'no sales';
  return settings.goal.kind === 'acos' ? `${percent(a)} ACOS` : `${(1 / a).toFixed(1)}x ROAS`;
}

export function blockReason(
  e: Evidence,
  settings: ClientSettings,
  currency: string,
  places: number,
): string {
  const spent = `${cash(e.totals.costMicros, currency)} on ${plural(e.totals.clicks, 'click')}`;
  const where = places > 1 ? ` across ${plural(places, 'ad group')}` : '';
  if (e.totals.ordersMilli === 0) {
    return `Spent ${spent}${where} with no orders, where ${expected(e.expectedOrders)} would be normal for this ${e.expectedFrom === 'ad group' ? 'ad group' : 'account'}.`;
  }
  return `Spent ${spent}${where} for ${orderText(e.totals)}, ${resultText(settings, e.totals, currency)} against a ${limitText(settings, e, currency)}.`;
}

export function patternReason(e: Evidence, currency: string, word: string, count: number): string {
  return `${plural(count, 'search', 'searches')} containing "${word}" spent ${cash(e.totals.costMicros, currency)} on ${plural(e.totals.clicks, 'click')} with ${orderText(e.totals)}, where ${expected(e.expectedOrders)} would be normal.`;
}

export function promoteReason(
  e: Evidence,
  settings: ClientSettings,
  currency: string,
  via: string,
): string {
  return `${orderText(e.totals)} from ${plural(e.totals.clicks, 'click')} at ${resultText(settings, e.totals, currency)}, better than the ${limitText(settings, e, currency)}, but it only shows through ${via}.`;
}

export function bidReason(
  e: Evidence,
  settings: ClientSettings,
  currency: string,
  change: number,
  leftOut: { readonly blocked: number; readonly suggested: number },
  capped: boolean,
): string {
  const parts = [
    leftOut.suggested > 0 && `${cash(leftOut.suggested, currency)} of searches to block`,
    leftOut.blocked > 0 && `${cash(leftOut.blocked, currency)} of searches already blocked`,
  ].filter(Boolean);
  const after = parts.length > 0 ? ` after leaving out ${parts.join(' and ')}` : '';
  const result =
    e.totals.ordersMilli === 0
      ? `Spent ${cash(e.totals.costMicros, currency)} on ${plural(e.totals.clicks, 'click')} with no orders`
      : `${orderText(e.totals)} at ${resultText(settings, e.totals, currency)}`;
  const direction = change < 0 ? 'above' : 'inside';
  const side =
    settings.goal.kind === 'roas' && e.totals.ordersMilli > 0
      ? change < 0
        ? 'below'
        : 'above'
      : direction;
  return `${result}${after}, ${side} the ${limitText(settings, e, currency)}, so the bid can ${change < 0 ? 'drop' : 'rise'} ${percent(Math.abs(change))}${capped ? ', the most allowed in one step' : ''}.`;
}

export function competeReason(
  currency: string,
  count: number,
  winner: { campaign: string; totals: Totals },
  loserTotals: Totals,
  settings: ClientSettings,
): string {
  return `Shows in ${count} campaigns. "${winner.campaign}" gets ${orderText(winner.totals)} at ${resultText(settings, winner.totals, currency)}; the rest spent ${cash(loserTotals.costMicros, currency)} for ${orderText(loserTotals)}.`;
}

export function driftReason(
  currency: string,
  before: number,
  after: number,
  clicks: number,
  cpc: number,
): string {
  const change = after / before - 1;
  const signed = (n: number): string => `${n >= 0 ? 'up' : 'down'} ${percent(Math.abs(n))}`;
  return `Weekly spend went ${signed(change)}, from ${cash(before, currency)} to ${cash(after, currency)}: clicks ${signed(clicks)}, cost per click ${signed(cpc)}.`;
}
