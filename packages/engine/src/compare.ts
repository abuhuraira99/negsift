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
/** Fewer clicks than this on either side and a better or worse return is chance. */
const MIN_CLICKS = 10;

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
 * Compares the periods before and after each change.
 *
 * Windows follow what the reports cover. Daily lines are compared day by day, with the upload day left out.
 * Weekly lines can't be split, so a week that ends on the upload day counts as before, and a week with the
 * upload in the middle counts as neither. "Before" reaches back until it covers as many days as "after".
 *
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
  const spans = new Map([...byAccount].map(([key, rows]) => [key, coveredSpans(rows)]));

  return changes.map((change) => {
    const key = accountKey(change.platform, change.account, change.currency);
    const rows = byAccount.get(key) ?? [];
    const applied = toEpochDay(change.appliedOn);
    // Spend is final at once. Orders keep arriving for some days, so a return is judged a little later.
    const settling = change.action.type === 'negative' ? 0 : settlingDays;
    const lastDay = Math.min((last.get(key) ?? applied) - settling, applied + MAX_WINDOW);
    const all = spans.get(key) ?? [];
    const windows = {
      after: pickWindow(
        all.filter((s) => s.start > applied && s.end <= lastDay),
        Infinity,
      ),
      before: { start: applied, end: applied, days: 0 },
    };
    windows.before = pickWindow(
      all.filter((s) => s.end < applied || (s.end === applied && s.end > s.start)).reverse(),
      Math.max(windows.after.days, MIN_AFTER),
    );
    const matches = matcher(change.action);
    const own = { before: emptyTotals(), after: emptyTotals() };
    const rest = { before: emptyTotals(), after: emptyTotals() };
    for (const fact of rows) {
      const start = toEpochDay(fact.day);
      const end = start + fact.days - 1;
      for (const side of ['before', 'after'] as const) {
        const w = windows[side];
        if (w.days === 0 || start < w.start || end > w.end) continue;
        if (side === 'before' && start === applied) continue;
        addTo(matches(fact) ? own[side] : rest[side], fact);
      }
    }
    const side = (name: 'before' | 'after'): Side => ({
      from: fromEpochDay(windows[name].start),
      to: fromEpochDay(windows[name].end),
      days: windows[name].days,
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

interface Span {
  readonly start: number;
  readonly end: number;
}

/** The distinct periods an account's lines cover, oldest first. */
function coveredSpans(rows: readonly Fact[]): Span[] {
  const seen = new Map<string, Span>();
  for (const f of rows) {
    const key = `${f.day}/${f.days}`;
    if (seen.has(key)) continue;
    const start = toEpochDay(f.day);
    seen.set(key, { start, end: start + f.days - 1 });
  }
  return [...seen.values()].sort((a, b) => a.end - b.end || a.start - b.start);
}

/** Takes periods in order until they cover enough days. */
function pickWindow(spans: readonly Span[], enough: number): Span & { days: number } {
  const days = new Set<number>();
  let start = Infinity;
  let end = -Infinity;
  for (const s of spans) {
    if (days.size >= enough) break;
    for (let d = s.start; d <= s.end; d++) days.add(d);
    start = Math.min(start, s.start);
    end = Math.max(end, s.end);
  }
  return days.size === 0 ? { start: 0, end: 0, days: 0 } : { start, end, days: days.size };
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
  if (improved === null || Math.min(before.totals.clicks, after.totals.clicks) < MIN_CLICKS)
    return 'unclear';
  if (improved >= 0.8) return 'better';
  return improved <= 0.2 ? 'worse' : 'unclear';
}

/** Spend per week in a window, so windows with missing days compare fairly. */
export const perWeek = (side: Side, pick: (t: Totals) => number): number =>
  side.days > 0 ? (pick(side.totals) / side.days) * 7 : 0;
