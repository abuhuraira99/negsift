import { analyse } from './analyse.ts';
import type { AnalyseOptions } from './analyse.ts';
import { fromEpochDay, toEpochDay } from './dates.ts';
import type { Day } from './dates.ts';
import { joinKey } from './keys.ts';
import { previewCutoff } from './rules.ts';
import type { Rule } from './rules.ts';
import { negativeBlocks } from './text.ts';
import { addTo, emptyTotals } from './totals.ts';
import type { ClientSettings, Fact, Suggestion, Totals } from './types.ts';

export interface PreviewChange {
  readonly suggestion: Suggestion;
  /** What the affected searches did after the cutoff, which the rule could not have known. */
  readonly afterwards: Totals;
}

export interface RulePreview {
  readonly cutoff: Day;
  readonly last: Day;
  /** Suggestions that exist only because of the rule. */
  readonly added: readonly PreviewChange[];
  /** Suggestions the rule would have hidden. */
  readonly hidden: readonly PreviewChange[];
  /** Suggestions the rule would have put in the one-step group. */
  readonly ready: readonly PreviewChange[];
}

/**
 * Replays a rule on the data as it stood four weeks ago, then shows what those searches did next.
 * Nothing after the cutoff is visible to the rule.
 */
export function previewRule(
  facts: readonly Fact[],
  settings: ClientSettings,
  rule: Rule,
  options: AnalyseOptions = {},
): RulePreview | null {
  let lastDay = -Infinity;
  let firstDay = Infinity;
  for (const f of facts) {
    const start = toEpochDay(f.day);
    lastDay = Math.max(lastDay, start + f.days - 1);
    firstDay = Math.min(firstDay, start);
  }
  if (!Number.isFinite(lastDay)) return null;
  const last = fromEpochDay(lastDay);
  const cutoff = previewCutoff(last);
  const edge = toEpochDay(cutoff);
  if (edge <= firstDay) return null;
  const past = facts.filter((f) => toEpochDay(f.day) + f.days - 1 <= edge);
  const later = facts.filter((f) => toEpochDay(f.day) > edge);
  const others = (options.rules ?? []).filter((r) => r.id !== rule.id);
  const without = analyse(past, settings, { ...options, rules: others }).suggestions;
  const withRule = analyse(past, settings, { ...options, rules: [...others, rule] }).suggestions;
  const before = new Map(without.map((s) => [s.key, s]));
  const after = new Map(withRule.map((s) => [s.key, s]));

  const byTerm = new Map<string, Fact[]>();
  for (const f of later) {
    const key = joinKey(f.platform, f.account, f.term);
    const list = byTerm.get(key);
    if (list) list.push(f);
    else byTerm.set(key, [f]);
  }
  const follow = (suggestion: Suggestion): PreviewChange => {
    const totals = emptyTotals();
    const { action } = suggestion;
    if (action.type === 'negative') {
      const places = new Set(action.places.map((p) => joinKey(p.campaign, p.adGroup)));
      const pool =
        action.match === 'exact'
          ? (byTerm.get(joinKey(suggestion.platform, suggestion.account, action.text)) ?? [])
          : later;
      for (const f of pool) {
        if (f.platform !== suggestion.platform || f.account !== suggestion.account) continue;
        const inPlace =
          places.has(joinKey(f.campaign, f.adGroup)) || places.has(joinKey(f.campaign, ''));
        if (inPlace && negativeBlocks(action, f.term)) addTo(totals, f);
      }
    }
    return { suggestion, afterwards: totals };
  };
  return {
    cutoff,
    last,
    added: withRule.filter((s) => !before.has(s.key)).map(follow),
    hidden: without.filter((s) => !after.has(s.key)).map(follow),
    ready: withRule.filter((s) => s.readyBy === rule.name).map(follow),
  };
}
