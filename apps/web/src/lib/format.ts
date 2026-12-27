import { acos, formatDay, formatMoney, money, orders, percent, roas } from '@negsift/engine';
import type { Goal, Platform, SuggestionKind, Totals } from '@negsift/engine';

export const cash = (micros: number, currency: string, whole = false): string =>
  formatMoney(money(Math.round(micros), currency), { whole });
export const count = (n: number): string => n.toLocaleString('en-US');
export const share = (n: number | null, digits = 0): string =>
  n === null ? '–' : percent(n, digits);
export const sure = (p: number): string => (p > 0.99 ? '99%+' : percent(p));
export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${count(n)} ${n === 1 ? one : many}`;
export const orderCount = (t: Totals): string => count(Math.round(orders(t) * 100) / 100);
export { formatDay };

/** The efficiency number this client thinks in. */
export function efficiency(t: Totals, goal: Goal, currency: string): string {
  if (goal.kind === 'cpa')
    return t.ordersMilli > 0 ? cash(t.costMicros / orders(t), currency) : '–';
  if (goal.kind === 'roas')
    return t.costMicros > 0 && t.salesMicros > 0 ? `${(roas(t) ?? 0).toFixed(1)}x` : '–';
  return share(acos(t));
}
export const efficiencyName = (goal: Goal): string =>
  ({ acos: 'ACOS', roas: 'ROAS', cpa: 'Per order' })[goal.kind];

/** "ACOS 24%, now 19%", or "no sales" where there is nothing to divide by. */
export function beforeAndNow(
  r: {
    readonly before: { readonly totals: Totals };
    readonly after: { readonly totals: Totals };
    readonly currency: string;
  },
  goal: Goal,
): string {
  const [was, now] = [r.before, r.after].map(({ totals }) =>
    totals.ordersMilli > 0
      ? `${efficiencyName(goal)} ${efficiency(totals, goal, r.currency)}`
      : 'No sales',
  );
  return `${was}, now ${now === 'No sales' ? 'no sales' : now?.replace(`${efficiencyName(goal)} `, '')}`;
}

export const KIND_NAMES: Record<SuggestionKind, string> = {
  block: 'Block',
  block_phrase: 'Block a word',
  compete: 'Keep one',
  bid: 'Change bid',
  promote: 'Promote',
};
export const KIND_ORDER: readonly SuggestionKind[] = [
  'block',
  'block_phrase',
  'compete',
  'bid',
  'promote',
];

const AUTOMATIC: Record<string, string> = {
  'close-match': 'Automatic, close match',
  'loose-match': 'Automatic, loose match',
  substitutes: 'Automatic, similar products',
  complements: 'Automatic, related products',
};
/** Amazon's names for automatic targeting mean nothing to a client. */
export const plainTarget = (subject: string): string => AUTOMATIC[subject.toLowerCase()] ?? subject;

export const PLATFORM_SHORT: Record<Platform, string> = {
  amazon: 'Amazon',
  walmart: 'Walmart',
  google: 'Google',
  microsoft: 'Microsoft',
};

export const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function when(at: string): string {
  const d = new Date(at);
  return `${formatDay(d.toISOString().slice(0, 10), false)}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** A share as the number a person would type: 0.285 is "28.5". */
export const percentText = (n: number): string => String(Math.round(n * 1000) / 10);
