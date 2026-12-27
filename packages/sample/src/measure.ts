import {
  accountKey,
  analyse,
  allowedCostPerOrder,
  bidKey,
  containsPhrase,
  DEFAULT_SETTINGS,
  words,
} from '@negsift/engine';
import type { AnalysisResult, ClientSettings, Fact, Suggestion } from '@negsift/engine';
import { CLIENTS, settingsFor } from './catalog.ts';
import { simulate } from './simulate.ts';
import { buildWorld } from './world.ts';
import type { Plant, World } from './world.ts';

/** Scores a set of suggestions against the hidden truth of the sample world. */

export interface Tally {
  planted: number;
  found: number;
  suggested: number;
  /** Suggestions the true rates prove wrong. */
  wrong: number;
  wastedMicros: number;
  foundMicros: number;
}

export type Scores = Record<Plant, Tally>;

const PLANT_KINDS: Record<Plant, Suggestion['kind'] | 'drift'> = {
  waste_term: 'block',
  waste_words: 'block_phrase',
  hidden_winner: 'promote',
  competing: 'compete',
  bid_too_high: 'bid',
  bid_too_low: 'bid',
  spend_jump: 'drift',
};

export const emptyScores = (): Scores =>
  Object.fromEntries(
    Object.keys(PLANT_KINDS).map((k) => [
      k,
      { planted: 0, found: 0, suggested: 0, wrong: 0, wastedMicros: 0, foundMicros: 0 },
    ]),
  ) as Scores;

interface Truth {
  clicks: number;
  cost: number;
  orders: number;
  sales: number;
}

/** True long-run cost per order over what the client can pay. Above 1 loses money. */
function trueRatio(
  streams: World['streams'],
  settings: ClientSettings,
  limit: 'break-even' | 'target',
): number {
  const t: Truth = { clicks: 0, cost: 0, orders: 0, sales: 0 };
  for (const s of streams) {
    t.clicks += s.clicksPerDay;
    t.cost += s.clicksPerDay * s.clickCost;
    t.orders += s.clicksPerDay * s.rate;
    t.sales += s.clicksPerDay * s.rate * s.orderValue;
  }
  const value = t.orders > 0 ? (t.sales / t.orders) * 1e6 : null;
  const allowed = allowedCostPerOrder(
    settings,
    value,
    limit,
    settings.goal.kind === 'cpa' ? settings.goal.currency : '',
  );
  if (allowed === null || t.orders === 0) return Infinity;
  return ((t.cost / t.orders) * 1e6) / allowed;
}

export function score(
  world: World,
  result: AnalysisResult,
  facts: readonly Fact[],
  settings: ClientSettings,
  scores: Scores,
  onJudged: (s: Suggestion, wrong: boolean) => void = () => {},
): void {
  const spent = (match: (f: Fact) => boolean): number =>
    facts.reduce((n, f) => (match(f) ? n + f.costMicros : n), 0);
  const { suggestions } = result;
  for (const p of world.planted) {
    const tally = scores[p.plant];
    tally.planted++;
    const phrase = words(p.subject);
    let cost = 0;
    let found = false;
    switch (p.plant) {
      case 'waste_term':
        cost = spent((f) => f.term === p.subject);
        found = suggestions.some(
          (s) =>
            (s.kind === 'block' && s.subject === p.subject) ||
            (s.members?.some((m) => m.term === p.subject) ?? false),
        );
        break;
      case 'waste_words':
        cost = spent((f) => containsPhrase(words(f.term), phrase));
        found = suggestions.some(
          (s) => s.kind === 'block_phrase' && containsPhrase(words(s.subject), phrase),
        );
        break;
      case 'hidden_winner':
        cost = spent((f) => f.term === p.subject);
        found = suggestions.some((s) => s.kind === 'promote' && s.subject === p.subject);
        break;
      case 'competing':
        cost = spent((f) => f.term === p.subject && f.campaign === p.campaign);
        found = suggestions.some((s) => s.kind === 'compete' && s.subject === p.subject);
        break;
      case 'bid_too_high':
      case 'bid_too_low':
        cost = spent((f) => f.target === p.subject && f.matchType === 'exact');
        found = suggestions.some(
          (s) =>
            s.action.type === 'bid' &&
            s.subject === p.subject &&
            s.evidence.confidence > 0 &&
            (p.plant === 'bid_too_high') === cutsBid(s),
        );
        break;
      case 'spend_jump':
        cost = spent((f) => f.campaign === p.campaign);
        found = result.drift.some(
          (d) => d.campaign === p.campaign && d.afterMicros > d.beforeMicros,
        );
        break;
    }
    tally.wastedMicros += cost;
    if (found) {
      tally.found++;
      tally.foundMicros += cost;
    }
  }

  for (const s of suggestions) {
    const { action } = s;
    if (action.type === 'negative') {
      const places = new Set(action.places.map((p) => `${p.campaign}|${p.adGroup}`));
      const phrase = words(action.text);
      const hit = world.streams.filter((x) => {
        const tokens = words(x.term);
        const text =
          action.match === 'exact'
            ? tokens.join(' ') === phrase.join(' ')
            : containsPhrase(tokens, phrase);
        return (
          text &&
          (places.has(`${x.keyword.campaign}|${x.keyword.adGroup}`) ||
            places.has(`${x.keyword.campaign}|`))
        );
      });
      const plant: Plant =
        s.kind === 'block' ? 'waste_term' : s.kind === 'compete' ? 'competing' : 'waste_words';
      scores[plant].suggested++;
      const wrong = trueRatio(hit, settings, s.kind === 'compete' ? 'target' : 'break-even') <= 1;
      if (wrong) scores[plant].wrong++;
      onJudged(s, wrong);
    } else if (action.type === 'keyword') {
      scores.hidden_winner.suggested++;
      if (
        trueRatio(
          world.streams.filter((x) => x.term === s.subject),
          settings,
          'target',
        ) > 1
      )
        scores.hidden_winner.wrong++;
    } else {
      const key = bidKey(action.campaign, action.adGroup, action.target, action.matchType);
      const cut = cutsBid(s);
      const tally = scores[cut ? 'bid_too_high' : 'bid_too_low'];
      tally.suggested++;
      const blocked = new Set(
        suggestions.flatMap((x) =>
          x.action.type === 'negative' && x.action.match === 'exact' ? [x.subject] : [],
        ),
      );
      const ratio = trueRatio(
        world.streams.filter(
          (x) =>
            bidKey(x.keyword.campaign, x.keyword.adGroup, x.keyword.text, x.keyword.matchType) ===
              key && !blocked.has(x.term),
        ),
        settings,
        'target',
      );
      if (cut ? ratio <= 1 : ratio > 1) tally.wrong++;
    }
  }
  for (const d of result.drift) {
    scores.spend_jump.suggested++;
    if (d.campaign !== world.jump?.campaign) scores.spend_jump.wrong++;
  }
}

const cutsBid = (s: Suggestion): boolean => / drop /.test(s.reason);

/** The fixed click limit many teams use, scored the same way for comparison. */
export function clickLimitRule(
  world: World,
  facts: readonly Fact[],
  settings: ClientSettings,
  limit: number,
  scores: Scores,
): void {
  const terms = new Map<string, { clicks: number; orders: number }>();
  for (const f of facts) {
    const t = terms.get(f.term) ?? { clicks: 0, orders: 0 };
    t.clicks += f.clicks;
    t.orders += f.ordersMilli;
    terms.set(f.term, t);
  }
  const picked = new Set(
    [...terms].filter(([, t]) => t.clicks >= limit && t.orders === 0).map(([term]) => term),
  );
  const tally = scores.waste_term;
  for (const p of world.planted) {
    if (p.plant !== 'waste_term') continue;
    tally.planted++;
    if (picked.has(p.subject)) tally.found++;
  }
  for (const term of picked) {
    tally.suggested++;
    if (
      trueRatio(
        world.streams.filter((s) => s.term === term),
        settings,
        'break-even',
      ) <= 1
    )
      tally.wrong++;
  }
}

export interface MeasureOptions {
  readonly seeds: readonly (number | string)[];
  readonly weeks: number;
  readonly settings?: Partial<ClientSettings>;
  /** Hears about every negative suggested and whether the hidden rates prove it wrong. */
  readonly onJudged?: (s: Suggestion, wrong: boolean) => void;
}

export function measure(options: MeasureOptions): {
  engine: Scores;
  tenClicks: Scores;
  twentyClicks: Scores;
  accounts: number;
  spendMicros: number;
} {
  const engine = emptyScores();
  const tenClicks = emptyScores();
  const twentyClicks = emptyScores();
  let accounts = 0;
  let spendMicros = 0;
  for (const seed of options.seeds) {
    for (const client of CLIENTS) {
      const settings = { ...settingsFor(client, DEFAULT_SETTINGS), ...options.settings };
      for (const account of client.accounts) {
        const world = buildWorld(client, account, seed);
        const from = '2026-10-26';
        const days = options.weeks * 7;
        const jumpDay = new Date(Date.parse(`${from}T00:00:00Z`) + (days - 7) * 86_400_000)
          .toISOString()
          .slice(0, 10);
        const facts = simulate(world, { from, days, jumpFrom: jumpDay, seed });
        const bids = new Map(
          world.keywords.map((k) => [
            bidKey(k.campaign, k.adGroup, k.text, k.matchType),
            k.bidMicros,
          ]),
        );
        const known = new Map([
          [accountKey(account.platform, account.label, account.currency), { bids }],
        ]);
        score(
          world,
          analyse(facts, settings, { known }),
          facts,
          settings,
          engine,
          options.onJudged,
        );
        clickLimitRule(world, facts, settings, 10, tenClicks);
        clickLimitRule(world, facts, settings, 20, twentyClicks);
        accounts++;
        spendMicros += facts.reduce((n, f) => n + f.costMicros, 0);
      }
    }
  }
  return { engine, tenClicks, twentyClicks, accounts, spendMicros };
}
