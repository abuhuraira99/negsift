import { addDays } from './dates.ts';
import type { Day } from './dates.ts';
import { containsPhrase, words } from './text.ts';
import type { Platform, Suggestion, SuggestionKind, Totals } from './types.ts';
import { orders } from './totals.ts';

/**
 * A client's own rule. Every condition that is set must hold.
 * - block: suggest blocking a search even when the statistics alone aren't sure yet
 * - leave: never raise suggestions like this
 * - ready: put matching suggestions in the group that can be approved in one step
 * No rule changes anything by itself. A person still approves.
 */
export interface Rule {
  readonly id: string;
  readonly name: string;
  readonly effect: 'block' | 'leave' | 'ready';
  readonly when: RuleConditions;
}

export interface RuleConditions {
  readonly platforms?: readonly Platform[];
  readonly kinds?: readonly SuggestionKind[];
  /** Applies only to accounts in this currency. */
  readonly minSpend?: { readonly micros: number; readonly currency: string };
  readonly minClicks?: number;
  readonly maxOrders?: number;
  readonly minConfidence?: number;
  /** Any of these words or phrases in the search. */
  readonly contains?: readonly string[];
  readonly campaignContains?: string;
}

export interface RuleSubject {
  readonly platform: Platform;
  readonly currency: string;
  readonly kind: SuggestionKind;
  readonly subject: string;
  readonly campaigns: readonly string[];
  readonly totals: Totals;
  readonly confidence: number;
}

export function ruleMatches(rule: Rule, item: RuleSubject): boolean {
  const { when } = rule;
  if (when.platforms?.length && !when.platforms.includes(item.platform)) return false;
  if (when.kinds?.length && !when.kinds.includes(item.kind)) return false;
  if (when.minSpend) {
    if (when.minSpend.currency !== item.currency) return false;
    if (item.totals.costMicros < when.minSpend.micros) return false;
  }
  if (when.minClicks !== undefined && item.totals.clicks < when.minClicks) return false;
  if (when.maxOrders !== undefined && orders(item.totals) > when.maxOrders) return false;
  if (when.minConfidence !== undefined && item.confidence < when.minConfidence) return false;
  if (when.contains?.length) {
    const tokens = words(item.subject);
    if (!when.contains.some((phrase) => containsPhrase(tokens, words(phrase)))) return false;
  }
  if (when.campaignContains) {
    const needle = when.campaignContains.toLowerCase();
    if (!item.campaigns.some((c) => c.toLowerCase().includes(needle))) return false;
  }
  return true;
}

/** A rule with no conditions would match everything, which is never what someone meant. */
export function ruleProblem(rule: Rule): string | null {
  const { kinds, ...narrowing } = rule.when;
  const set = Object.values(narrowing).some((v) =>
    Array.isArray(v) ? v.length > 0 : v !== undefined && v !== '',
  );
  if (!set && !(rule.effect !== 'block' && kinds?.length)) return 'Add at least one condition.';
  if (
    rule.effect === 'block' &&
    rule.when.minClicks === undefined &&
    !rule.when.minSpend &&
    !rule.when.contains?.length
  ) {
    return 'A blocking rule needs a minimum spend, a minimum number of clicks or a word to look for.';
  }
  return null;
}

export const subjectOf = (s: Suggestion): RuleSubject => ({
  platform: s.platform,
  currency: s.currency,
  kind: s.kind,
  subject: s.subject,
  campaigns: s.places.map((p) => p.campaign),
  totals: s.evidence.totals,
  confidence: s.evidence.confidence,
});

/** The day a preview pretends to be standing on: the end of the data minus the look-ahead. */
export const previewCutoff = (last: Day, lookAhead = 28): Day => addDays(last, -lookAhead);
