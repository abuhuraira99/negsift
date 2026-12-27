import type { Result } from '@negsift/api';
import { perWeek } from '@negsift/engine';
import type { Outcome } from '@negsift/engine';

export const OUTCOMES: Record<Outcome, string> = {
  stopped: 'Spending stopped',
  reduced: 'Spending less',
  still_spending: 'Still spending',
  better: 'Selling for less',
  worse: 'Selling for more',
  unclear: 'Too close to call',
  waiting: 'Waiting for a full week',
};

export const weekly = (r: Result, side: 'before' | 'after'): number =>
  perWeek(r[side], (t) => t.costMicros);

/** Weekly spend before and after on blocked searches, per currency. Changes still waiting for data are left out. */
export function stopped(
  results: readonly Result[],
): { currency: string; before: number; after: number; changes: number }[] {
  const totals = new Map<
    string,
    { currency: string; before: number; after: number; changes: number }
  >();
  for (const r of results) {
    if (r.action.type !== 'negative' || r.outcome === 'waiting' || r.undone) continue;
    const t = totals.get(r.currency) ?? { currency: r.currency, before: 0, after: 0, changes: 0 };
    t.before += weekly(r, 'before');
    t.after += weekly(r, 'after');
    t.changes += 1;
    totals.set(r.currency, t);
  }
  return [...totals.values()];
}
