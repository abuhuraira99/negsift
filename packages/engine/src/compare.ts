import { fromEpochDay, toEpochDay } from './dates.ts';
import type { Day } from './dates.ts';
import { accountKey, bidKey, joinKey } from './keys.ts';
import { probHigher } from './stats.ts';
import { negativeBlocks, words } from './text.ts';
import { addTo, emptyTotals, orders } from './totals.ts';
import type { Action, Fact, Platform, Totals } from './types.ts';

/** A change that was approved, exported and uploaded, ready to be followed up. */
export interface AppliedChange {
  readonly id: string;
  readonly platform: Platform;
  readonly account: string;
  readonly currency: string;
  readonly action: Action;
  /** The day the file was uploaded, in the ad account's time zone. */
  readonly appliedOn: Day;
}

export interface Side {
  readonly from: Day;
  readonly to: Day;
  /** Days in this window that the imported reports cover. */
  readonly days: number;
  readonly totals: Totals;
}

export type Outcome =
  'waiting' | 'stopped' | 'reduced' | 'still_spending' | 'better' | 'worse' | 'unclear';

export interface Comparison {
  readonly id: string;
  readonly outcome: Outcome;
  readonly before: Side;
  readonly after: Side;
  /** The rest of the account over the same two windows, to show what moved anyway. */
  readonly restBefore: Totals;
  readonly restAfter: Totals;
  /** Probability that orders per unit of spend improved. Null when it can't be compared. */
  readonly improved: number | null;
}

const MAX_WINDOW = 28;
const MIN_AFTER = 7;

type Matcher = (fact: Fact) => boolean;

function matcher(action: Action): Matcher {
  if (action.type === 'bid') {
    const key = bidKey(action.campaign, action.adGroup, action.target, action.matchType);
    return (f) => bidKey(f.campaign, f.adGroup, f.target, f.matchType) === key;
  }
  if (action.type === 'keyword') {
    const text = words(action.text).join(' ');
    return (f) => words(f.term).join(' ') === text;
  }
  const places = new Set(action.places.map((p) => joinKey(p.campaign, p.adGroup)));
  return (f) =>
    (places.has(joinKey(f.campaign, f.adGroup)) || places.has(joinKey(f.campaign, ''))) &&
    negativeBlocks(action, f.term);
}

/**
 * Compares equal periods before and after each change, leaving out the upload day itself.
 * It reports what happened next to the change. Season, price, stock and rivals move at the same time.
 */
export function compareChanges(
  facts: Iterable<Fact>,
  changes: readonly AppliedChange[],
  settlingDays = 0,
): Comparison[] {
  const byAccount = new Map<string, Fact[]>();
  const last = new Map<string, number>();
  const wanted = new Set(changes.map((c) => accountKey(c.platform, c.account, c.currency)));
  for (const fact of facts) {
    const key = accountKey(fact.platform, fact.account, fact.currency);
    if (!wanted.has(key)) continue;
    const list = byAccount.get(key);
    if (list) list.push(fact);
    else byAccount.set(key, [fact]);
    const end = toEpochDay(fact.day) + fact.days - 1;
    if (end > (last.get(key) ?? -Infinity)) last.set(key, end);
  }

  return changes.map((change) => {
    const key = accountKey(change.platform, change.account, change.currency);
    const rows = byAccount.get(key) ?? [];
    const applied = toEpochDay(change.appliedOn);
    const lastDay = (last.get(key) ?? applied) - settlingDays;
    const length = Math.max(0, Math.min(MAX_WINDOW, lastDay - applied));
    const windowLength = Math.max(length, MIN_AFTER);
    const matches = matcher(change.action);
    const sides = {
      before: { start: applied - windowLength, end: applied - 1, days: new Set<number>() },
      after: { start: applied + 1, end: applied + length, days: new Set<number>() },
    };
    const own = { before: emptyTotals(), after: emptyTotals() };
    const rest = { before: emptyTotals(), after: emptyTotals() };
    for (const fact of rows) {
      const start = toEpochDay(fact.day);
      const end = start + fact.days - 1;
      for (const side of ['before', 'after'] as const) {
        const w = sides[side];
        if (start < w.start || end > w.end) continue;
        for (let d = start; d <= end; d++) w.days.add(d);
        addTo(matches(fact) ? own[side] : rest[side], fact);
      }
    }
    const side = (name: 'before' | 'after'): Side => ({
      from: fromEpochDay(sides[name].start),
      to: fromEpochDay(Math.max(sides[name].end, sides[name].start)),
      days: sides[name].days.size,
      totals: own[name],
    });
    const before = side('before');
    const after = side('after');
    const improved = improvement(own.before, own.after);
    return {
      id: change.id,
      outcome: judgeOutcome(change.action, before, after, improved),
      before,
      after,
      restBefore: rest.before,
      restAfter: rest.after,
      improved,
    };
  });
}

function improvement(before: Totals, after: Totals): number | null {
  if (before.clicks === 0 || after.clicks === 0) return null;
  // Weak shared prior: half an order at the average spend per order of both periods.
  const k = orders(before) + orders(after) + 0.5;
  const spend = before.costMicros + after.costMicros;
  if (spend === 0) return null;
  const prior = 0.5 / (k / spend);
  return probHigher(
    { shape: orders(after) + 0.5, rate: after.costMicros + prior },
    { shape: orders(before) + 0.5, rate: before.costMicros + prior },
  );
}

function judgeOutcome(action: Action, before: Side, after: Side, improved: number | null): Outcome {
  if (after.days < MIN_AFTER || before.days < MIN_AFTER) return 'waiting';
  if (action.type === 'negative') {
    const was = before.totals.costMicros / before.days;
    const now = after.totals.costMicros / after.days;
    if (now <= was * 0.05) return 'stopped';
    return now <= was * 0.5 ? 'reduced' : 'still_spending';
  }
  if (improved === null) return 'unclear';
  if (improved >= 0.8) return 'better';
  return improved <= 0.2 ? 'worse' : 'unclear';
}

/** Spend per week in a window, so windows with missing days compare fairly. */
export const perWeek = (side: Side, pick: (t: Totals) => number): number =>
  side.days > 0 ? (pick(side.totals) / side.days) * 7 : 0;
