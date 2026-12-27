import { CAPABILITIES } from './capabilities.ts';
import type { Capability } from './capabilities.ts';
import { Collector, settledClicks } from './collect.ts';
import type { AccountData, Cell } from './collect.ts';
import { fromEpochDay } from './dates.ts';
import { findDrift } from './drift.ts';
import { blendOrderValue, clicksUntilSure, judge, settingsFor } from './evidence.ts';
import type { Expectation, Judgement } from './evidence.ts';
import { accountKey, bidKey, isAsin, isPlaceholder, joinKey } from './keys.ts';
import { minorDigits } from './money.ts';
import { bidReason, blockReason, competeReason, patternReason, promoteReason } from './reasons.ts';
import { ruleMatches, subjectOf } from './rules.ts';
import type { Rule } from './rules.ts';
import { beliefHigher, beliefMean, fitMix } from './stats.ts';
import type { Belief, Mix } from './stats.ts';
import { createProtector, negativeBlocks, sameKeyword, words } from './text.ts';
import type { Protection } from './text.ts';
import { addTo, clickCost, emptyTotals, orders, sumTotals } from './totals.ts';
import type {
  AccountSummary,
  AnalysisResult,
  ClientSettings,
  Fact,
  Known,
  MatchType,
  Overlap,
  Place,
  ProtectedItem,
  Suggestion,
  Totals,
  WatchItem,
} from './types.ts';

export const ENGINE_VERSION = '1.0.0';

/** Fewer orders than this in the whole period and nothing in the account can be judged. */
const MIN_ACCOUNT_ORDERS = 5;
/** Blocking a search that has sold needs far stronger evidence than blocking one that hasn't. */
const BLOCK_WITH_ORDERS_CONFIDENCE = 0.975;
/** Word patterns are picked from thousands of candidates, so chance alone finds more of them. */
const PATTERN_CONFIDENCE = 0.95;
/** A word may contain a lucky order or two, but never more than a tenth of what would be normal. */
const PATTERN_ORDER_SHARE = 0.1;
const PATTERN_MIN_TERMS = 4;
const PATTERN_MIN_CLICKS = 20;
/** Two orders can be luck. A new keyword is worth managing from about three. */
const PROMOTE_MIN_ORDERS = 3;
const PROMOTE_CONFIDENCE = 0.9;
const MAX_WATCH = 1000;
const MAX_OVERLAPS = 500;

const STOP_WORDS = new Set(
  'a an and are at best by for from in is it my of on or the to with without vs near me your what how'.split(
    ' ',
  ),
);

interface PlaceData {
  readonly campaign: string;
  readonly adGroup: string;
  readonly adProduct: string;
  readonly cells: Cell[];
  readonly totals: Totals;
  settled: number;
}

interface TermData {
  readonly term: string;
  readonly protection: Protection | null;
  readonly places: Map<string, PlaceData>;
  readonly totals: Totals;
  settled: number;
}

interface Sums {
  clicks: number;
  orders: number;
  sales: number;
}

const without = (whole: Sums, part: Totals): Sums => ({
  clicks: whole.clicks - part.clicks,
  orders: whole.orders - orders(part),
  sales: whole.sales - part.salesMicros,
});

/** Averages for the account and each ad group, brand searches left out because they convert far better. */
class Baseline {
  readonly mix: Mix;
  readonly #account: Sums = { clicks: 0, orders: 0, sales: 0 };
  readonly #groups = new Map<string, Sums>();

  constructor(terms: Iterable<TermData>) {
    const observations: { clicks: number; orders: number }[] = [];
    for (const term of terms) {
      if (term.protection?.kind === 'brand') continue;
      observations.push({ clicks: term.totals.clicks, orders: orders(term.totals) });
      for (const [key, place] of term.places) {
        let group = this.#groups.get(key);
        if (!group) this.#groups.set(key, (group = { clicks: 0, orders: 0, sales: 0 }));
        for (const bucket of [group, this.#account]) {
          bucket.clicks += place.totals.clicks;
          bucket.orders += orders(place.totals);
          bucket.sales += place.totals.salesMicros;
        }
      }
    }
    this.mix = fitMix(observations);
  }

  get rate(): number {
    return this.#account.clicks > 0 ? this.#account.orders / this.#account.clicks : 0;
  }

  get orders(): number {
    return this.#account.orders;
  }

  /**
   * What to expect from a search in these ad groups, with its own numbers taken out first,
   * so a large search can't set the bar it is measured against.
   */
  expect(places: readonly PlaceData[], excludeSelf = true): Expectation {
    const own = sumTotals(places.map((p) => p.totals));
    const account = excludeSelf ? without(this.#account, own) : this.#account;
    const accountRate =
      (Math.max(account.orders, 0) + 0.5) /
      (Math.max(account.clicks, 0) + 0.5 / Math.max(this.rate, 0.001));
    const accountValue =
      account.orders > 0 && account.sales > 0 ? account.sales / account.orders : null;

    let rate = 0;
    let value = 0;
    let valueWeight = 0;
    let weight = 0;
    const groupWeight = this.mix.weight * 3;
    for (const place of places) {
      const group = this.#groups.get(joinKey(place.campaign, place.adGroup));
      if (!group) continue;
      const rest = excludeSelf ? without(group, place.totals) : group;
      const clicks = Math.max(rest.clicks, 0);
      const groupRate =
        (Math.max(rest.orders, 0) + accountRate * groupWeight) / (clicks + groupWeight);
      const share = Math.max(place.totals.clicks, 1);
      rate += groupRate * share;
      weight += share;
      const groupValue = blendOrderValue(
        {
          ...emptyTotals(),
          ordersMilli: Math.max(rest.orders, 0) * 1000,
          salesMicros: Math.max(rest.sales, 0),
        },
        accountValue,
      );
      if (groupValue !== null) {
        value += groupValue * share;
        valueWeight += share;
      }
    }
    const average = weight > 0 ? rate / weight : accountRate;
    // Dead searches pull the average down, so searches that can sell do better than it.
    const lift = this.rate > 0 ? this.mix.rate / this.rate : 1;
    return {
      mix: { ...this.mix, rate: average * lift },
      rate: average,
      from: places.length === 1 ? 'ad group' : 'account',
      orderValue: valueWeight > 0 ? value / valueWeight : accountValue,
    };
  }
}

function toPlace(place: PlaceData): Place {
  const targets = new Map<string, { text: string; matchType: MatchType; cost: number }>();
  for (const cell of place.cells) {
    const key = joinKey(cell.target, cell.matchType);
    const known = targets.get(key);
    if (known) known.cost += cell.totals.costMicros;
    else
      targets.set(key, {
        text: cell.target,
        matchType: cell.matchType,
        cost: cell.totals.costMicros,
      });
  }
  return {
    campaign: place.campaign,
    adGroup: place.adGroup,
    adProduct: place.adProduct,
    targets: [...targets.values()]
      .sort((a, b) => b.cost - a.cost)
      .map(({ text, matchType }) => ({ text, matchType })),
    totals: place.totals,
  };
}

const byCost = <T extends { readonly totals: Totals }>(a: T, b: T): number =>
  b.totals.costMicros - a.totals.costMicros;

/** A search that only shows because it is itself an exact keyword is handled by its bid, not blocked. */
const isOwnExactKeyword = (place: PlaceData, term: string): boolean =>
  place.cells.every(
    (c) => c.matchType === 'exact' && words(c.target).join(' ') === words(term).join(' '),
  );

class AccountAnalysis {
  readonly suggestions: Suggestion[] = [];
  readonly watch: WatchItem[] = [];
  readonly protectedItems: ProtectedItem[] = [];
  readonly overlaps: Overlap[] = [];
  readonly summary: AccountSummary;

  readonly #data: AccountData;
  readonly #settings: ClientSettings;
  readonly #known: Known;
  readonly #can: Capability;
  readonly #terms = new Map<string, TermData>();
  readonly #baseline: Baseline;
  readonly #from: string;
  readonly #to: string;
  /** Term and ad group pairs the tool wants blocked. Keeps waste from being counted twice. */
  readonly #blocked = new Set<string>();
  readonly #wasted = new Set<PlaceData>();
  /** Whether a negative in the account already stops a search in an ad group. */
  readonly #stopped = new Map<string, boolean>();
  readonly #negatives = new Map<string, NonNullable<Known['negatives']>[number][]>();
  readonly #blockRules: readonly Rule[];
  /** Spend the platform reports without saying what was searched. */
  readonly #unnamed = emptyTotals();

  constructor(
    data: AccountData,
    settings: ClientSettings,
    known: Known,
    can: Capability,
    rules: readonly Rule[],
  ) {
    this.#blockRules = rules.filter((r) => r.effect === 'block');
    for (const negative of known.negatives ?? []) {
      const list = this.#negatives.get(negative.campaign);
      if (list) list.push(negative);
      else this.#negatives.set(negative.campaign, [negative]);
    }
    this.#data = data;
    this.#settings = settings;
    this.#known = known;
    this.#can = can;
    this.#from = fromEpochDay(data.first);
    this.#to = fromEpochDay(data.last);

    const protect = createProtector(settings.brandTerms, settings.protectedTerms);
    for (const cell of data.cells.values()) {
      if (isPlaceholder(cell.term, data.platform)) {
        addTo(this.#unnamed, cell.totals);
        continue;
      }
      let term = this.#terms.get(cell.term);
      if (!term) {
        term = {
          term: cell.term,
          protection: protect(cell.term),
          places: new Map(),
          totals: emptyTotals(),
          settled: 0,
        };
        this.#terms.set(cell.term, term);
      }
      const settled = settledClicks(cell, data.last, settings.settlingDays);
      const key = joinKey(cell.campaign, cell.adGroup);
      let place = term.places.get(key);
      if (!place) {
        place = {
          campaign: cell.campaign,
          adGroup: cell.adGroup,
          adProduct: cell.adProduct,
          cells: [],
          totals: emptyTotals(),
          settled: 0,
        };
        term.places.set(key, place);
      }
      place.cells.push(cell);
      addTo(place.totals, cell.totals);
      place.settled += settled;
      addTo(term.totals, cell.totals);
      term.settled += settled;
    }
    this.#baseline = new Baseline(this.#terms.values());

    const goalFits = settings.goal.kind !== 'cpa' || settings.goal.currency === data.currency;
    const judgeable = this.#baseline.orders >= MIN_ACCOUNT_ORDERS && goalFits;
    if (judgeable) {
      this.#judgeTerms();
      this.#findPatterns();
      this.#findPromotions();
      this.#findBids();
    }
    this.#listProtected();
    this.summary = this.#summarise(judgeable);
    this.suggestions.sort((a, b) => b.weeklyMicros - a.weeklyMicros || (a.key < b.key ? -1 : 1));
    this.watch.sort(byCost).splice(MAX_WATCH);
    this.overlaps.sort(byCost).splice(MAX_OVERLAPS);
    this.protectedItems.sort(byCost);
  }

  #base(): Pick<Suggestion, 'platform' | 'account' | 'currency'> {
    const { platform, account, currency } = this.#data;
    return { platform, account, currency };
  }

  #key(...parts: string[]): string {
    return joinKey(
      accountKey(this.#data.platform, this.#data.account, this.#data.currency),
      ...parts,
    );
  }

  #judge(
    places: readonly PlaceData[],
    totals: Totals,
    settled: number,
    limit: 'break-even' | 'target',
    claim: 'loses' | 'earns',
    expectation = this.#baseline.expect(places),
  ): Judgement | null {
    return judge({
      totals,
      settledClicks: claim === 'earns' ? totals.clicks : settled,
      from: this.#from,
      to: this.#to,
      expectation,
      settings: this.#settingsFor(places),
      limit,
      currency: this.#data.currency,
      claim,
    });
  }

  #settingsFor(places: readonly { readonly campaign: string }[]): ClientSettings {
    return settingsFor(this.#settings, new Set(places.map((p) => p.campaign)));
  }

  #alreadyBlocked(
    term: string,
    place: { readonly campaign: string; readonly adGroup: string },
  ): boolean {
    const rules = this.#negatives.get(place.campaign);
    if (!rules) return false;
    const key = joinKey(term, place.campaign, place.adGroup);
    let blocked = this.#stopped.get(key);
    if (blocked === undefined) {
      blocked = rules.some(
        (n) => (n.adGroup === '' || n.adGroup === place.adGroup) && negativeBlocks(n, term),
      );
      this.#stopped.set(key, blocked);
    }
    return blocked;
  }

  #judgeTerms(): void {
    for (const term of this.#terms.values()) {
      const campaigns = new Map<string, PlaceData[]>();
      for (const place of term.places.values()) {
        if (place.totals.clicks === 0) continue;
        const list = campaigns.get(place.campaign);
        if (list) list.push(place);
        else campaigns.set(place.campaign, [place]);
      }
      let outcome: Overlap['outcome'] = term.protection ? 'protected' : 'unclear';
      if (!term.protection) {
        const blocked = this.#tryBlock(term);
        if (!blocked && campaigns.size > 1 && this.#tryCompete(term, campaigns))
          outcome = 'suggested';
        if (blocked) outcome = 'suggested';
        const live = [...campaigns.values()].filter((list) =>
          list.some((p) => !this.#alreadyBlocked(term.term, p)),
        );
        if (outcome === 'unclear' && live.length < 2) outcome = 'handled';
      }
      if (campaigns.size > 1) {
        this.overlaps.push({
          ...this.#base(),
          term: term.term,
          totals: term.totals,
          campaigns: [...campaigns]
            .map(([campaign, places]) => ({
              campaign,
              totals: sumTotals(places.map((p) => p.totals)),
            }))
            .sort(byCost),
          outcome,
        });
      }
    }
  }

  #tryBlock(term: TermData): boolean {
    if (!this.#can.negativeExact) return false;
    const places = [...term.places.values()].filter(
      (p) =>
        p.totals.clicks > 0 &&
        !isOwnExactKeyword(p, term.term) &&
        !this.#alreadyBlocked(term.term, p),
    );
    if (places.length === 0) return false;
    const totals = sumTotals(places.map((p) => p.totals));
    const settled = places.reduce((s, p) => s + p.settled, 0);
    const expectation = this.#baseline.expect(places);
    const result = this.#judge(places, totals, settled, 'break-even', 'loses', expectation);
    if (!result) return false;
    const { evidence } = result;
    const sold = totals.ordersMilli > 0;
    const allowed = evidence.allowedCostPerOrderMicros;
    const sure = sold
      ? evidence.confidence >=
          Math.max(BLOCK_WITH_ORDERS_CONFIDENCE, this.#settings.blockConfidence) &&
        totals.costMicros >= 3 * allowed
      : evidence.confidence >= this.#settings.blockConfidence;

    const rule = this.#blockRules.find((r) =>
      ruleMatches(r, {
        ...this.#base(),
        kind: 'block',
        subject: term.term,
        campaigns: places.map((p) => p.campaign),
        totals,
        confidence: evidence.confidence,
      }),
    );
    if (rule || (sure && settled >= this.#settings.minClicksToBlock)) {
      const losing =
        sold && !rule
          ? places.filter(
              (p) =>
                (this.#judge([p], p.totals, p.settled, 'break-even', 'loses')?.evidence
                  .confidence ?? 0) >= 0.8,
            )
          : places;
      if (losing.length === 0) return false;
      this.#addNegative(
        'block',
        term.term,
        losing,
        evidence,
        blockReason(evidence, this.#settingsFor(places), this.#data.currency, losing.length),
        [],
        sure ? undefined : rule?.name,
      );
      return true;
    }
    if ((!sold || evidence.confidence >= 0.5) && totals.costMicros >= allowed * 0.25) {
      const clicks = sold
        ? null
        : clicksUntilSure(
            expectation.mix,
            settled,
            evidence.neededRate,
            this.#settings.blockConfidence,
          );
      this.watch.push({
        ...this.#base(),
        term: term.term,
        totals,
        confidence: evidence.confidence,
        clicksToDecide:
          clicks === null ? null : Math.max(clicks, this.#settings.minClicksToBlock - settled, 1),
        places: places.map(toPlace).sort(byCost),
      });
    }
    return false;
  }

  /** One search, several campaigns: keep the one that earns, stop paying for it in the ones that don't. */
  #tryCompete(term: TermData, campaigns: ReadonlyMap<string, PlaceData[]>): boolean {
    if (!this.#can.negativeExact) return false;
    const sides: {
      campaign: string;
      places: PlaceData[];
      totals: Totals;
      belief: Belief;
      cost: number;
      efficiency: number;
      losing: number;
    }[] = [];
    for (const [campaign, places] of campaigns) {
      const totals = sumTotals(places.map((p) => p.totals));
      const settled = places.reduce((s, p) => s + p.settled, 0);
      const result = this.#judge(places, totals, settled, 'target', 'loses');
      if (!result) return false;
      sides.push({
        campaign,
        places,
        totals,
        belief: result.belief,
        cost: clickCost(totals),
        // Orders per unit of spend, so an expensive click has to convert better to win.
        efficiency: beliefMean(result.belief) / clickCost(totals),
        losing: result.evidence.confidence,
      });
    }
    const winner = sides
      .filter((s) => orders(s.totals) >= 2)
      .sort((a, b) => b.efficiency - a.efficiency)[0];
    if (!winner || winner.losing > 0.5) return false;
    const losers = sides.filter(
      (s) =>
        s !== winner &&
        s.losing >= this.#settings.changeConfidence &&
        beliefHigher(winner.belief, winner.cost, s.belief, s.cost) >=
          this.#settings.blockConfidence &&
        s.places.some(
          (p) => !isOwnExactKeyword(p, term.term) && !this.#alreadyBlocked(term.term, p),
        ),
    );
    if (losers.length === 0) return false;
    const places = losers
      .flatMap((l) => l.places)
      .filter((p) => !isOwnExactKeyword(p, term.term) && !this.#alreadyBlocked(term.term, p));
    const totals = sumTotals(places.map((p) => p.totals));
    const settled = places.reduce((s, p) => s + p.settled, 0);
    const result = this.#judge(places, totals, settled, 'target', 'loses');
    if (!result || result.evidence.confidence < this.#settings.changeConfidence) return false;
    this.#addNegative(
      'compete',
      term.term,
      places,
      result.evidence,
      competeReason(this.#data.currency, sides.length, winner, totals, this.#settingsFor(places)),
      winner.places,
    );
    return true;
  }

  #addNegative(
    kind: 'block' | 'compete',
    term: string,
    places: readonly PlaceData[],
    evidence: Suggestion['evidence'],
    reason: string,
    context: readonly PlaceData[] = [],
    rule?: string,
  ): void {
    for (const place of places) {
      this.#blocked.add(joinKey(term, place.campaign, place.adGroup));
      // Spend in the weaker campaign isn't waste. The search sells, and some of it moves to the better one.
      if (kind === 'block') this.#wasted.add(place);
    }
    this.suggestions.push({
      ...this.#base(),
      key: this.#key(kind, term),
      kind,
      subject: term,
      reason,
      ...(rule ? { rule } : {}),
      stakeMicros: evidence.totals.costMicros,
      weeklyMicros: this.#weekly(evidence.totals.costMicros),
      evidence,
      places: [...places, ...context].map(toPlace).sort(byCost),
      action: {
        type: 'negative',
        match: 'exact',
        text: term,
        places: places.map(({ campaign, adGroup, adProduct }) => ({
          campaign,
          adGroup,
          adProduct,
        })),
      },
    });
  }

  /** Words that lose money across many searches, each too small to judge alone. */
  #findPatterns(): void {
    if (!this.#can.negativePhrase) return;
    const groups = new Map<string, TermData[]>();
    const guarded: string[][] = [];
    for (const term of this.#terms.values()) {
      const tokens = words(term.term);
      if (term.protection) {
        guarded.push(tokens);
        continue;
      }
      if (isAsin(term.term)) continue;
      const grams = new Set<string>();
      tokens.forEach((w, i) => {
        if (!STOP_WORDS.has(w) && w.length > 1) grams.add(w);
        const next = tokens[i + 1];
        if (next && !STOP_WORDS.has(w) && !STOP_WORDS.has(next)) grams.add(`${w} ${next}`);
      });
      for (const gram of grams) {
        const list = groups.get(gram);
        if (list) list.push(term);
        else groups.set(gram, [term]);
      }
    }
    // A phrase that appears in a protected search or in a live keyword is off limits.
    const offLimits = new Set<string>();
    const mark = (tokens: readonly string[]): void =>
      tokens.forEach((w, i) => {
        offLimits.add(w);
        const next = tokens[i + 1];
        if (next) offLimits.add(`${w} ${next}`);
      });
    guarded.forEach(mark);
    for (const entry of [...this.#settings.brandTerms, ...this.#settings.protectedTerms])
      mark(words(entry));
    for (const cell of this.#data.cells.values()) {
      if (cell.matchType === 'exact' || cell.matchType === 'phrase' || cell.matchType === 'broad') {
        mark(words(cell.target));
      }
    }

    const found: { gram: string; terms: TermData[]; places: PlaceData[]; judgement: Judgement }[] =
      [];
    for (const [gram, terms] of groups) {
      if (terms.length < PATTERN_MIN_TERMS || offLimits.has(gram)) continue;
      const places = terms
        .flatMap((t) => [...t.places.values()].filter((p) => !this.#alreadyBlocked(t.term, p)))
        .filter((p) => p.totals.clicks > 0);
      const totals = sumTotals(places.map((p) => p.totals));
      const settled = places.reduce((s, p) => s + p.settled, 0);
      if (settled < PATTERN_MIN_CLICKS) continue;
      // A loop, because a common word can be in more searches than a function takes arguments.
      const largest = terms.reduce((most, t) => Math.max(most, t.totals.costMicros), 0);
      if (largest > 0.6 * totals.costMicros) continue;
      const judgement = this.#judge(places, totals, settled, 'break-even', 'loses');
      if (!judgement || judgement.evidence.confidence < PATTERN_CONFIDENCE) continue;
      const sold = orders(totals);
      if (sold > 0 && sold > PATTERN_ORDER_SHARE * judgement.evidence.expectedOrders) continue;
      found.push({ gram, terms, places, judgement });
    }
    found.sort(
      (a, b) =>
        b.judgement.evidence.totals.costMicros - a.judgement.evidence.totals.costMicros ||
        a.gram.length - b.gram.length,
    );
    const taken = new Set<TermData>();
    for (const { gram, terms, places, judgement } of found) {
      const fresh = terms.filter((t) => !taken.has(t));
      if (fresh.length < PATTERN_MIN_TERMS || fresh.length < terms.length / 2) continue;
      terms.forEach((t) => taken.add(t));
      const { evidence } = judgement;
      const key = this.#key('block_phrase', gram);
      const spots = new Map<string, { campaign: string; adGroup: string; adProduct: string }>();
      for (const place of places) {
        this.#wasted.add(place);
        const wide = this.#can.phraseLevel(place.adProduct) === 'campaign';
        spots.set(joinKey(place.campaign, wide ? '' : place.adGroup), {
          campaign: place.campaign,
          adGroup: wide ? '' : place.adGroup,
          adProduct: place.adProduct,
        });
      }
      const members = new Set(terms.map((t) => t.term));
      this.suggestions.forEach((s, i) => {
        if (s.kind === 'block' && members.has(s.subject))
          this.suggestions[i] = { ...s, coveredBy: key };
      });
      for (const t of terms) {
        for (const p of t.places.values())
          this.#blocked.add(joinKey(t.term, p.campaign, p.adGroup));
      }
      this.suggestions.push({
        ...this.#base(),
        key,
        kind: 'block_phrase',
        subject: gram,
        reason: patternReason(evidence, this.#data.currency, gram, terms.length),
        stakeMicros: evidence.totals.costMicros,
        weeklyMicros: this.#weekly(evidence.totals.costMicros),
        evidence,
        places: places.map(toPlace).sort(byCost).slice(0, 50),
        action: {
          type: 'negative',
          match: 'phrase',
          text: gram,
          places: [...spots.values()],
        },
        members: terms.map((t) => ({ term: t.term, totals: t.totals })).sort(byCost),
      });
    }
  }

  #findPromotions(): void {
    if (!this.#can.addExactKeyword) return;
    const exact = new Set([...(this.#known.exactKeywords ?? [])].map(sameKeyword));
    const found = new Map<string, Suggestion>();
    const homes = new Map<
      string,
      {
        campaign: string;
        adGroup: string;
        adProduct: string;
        exact: number;
        vocabulary: Set<string>;
      }
    >();
    for (const cell of this.#data.cells.values()) {
      if (cell.matchType === 'exact') exact.add(sameKeyword(cell.target));
      if (cell.matchType === 'exact' || cell.matchType === 'phrase' || cell.matchType === 'broad') {
        const key = joinKey(cell.campaign, cell.adGroup);
        let home = homes.get(key);
        if (!home) {
          const { campaign, adGroup, adProduct } = cell;
          home = {
            campaign,
            adGroup,
            adProduct,
            exact: 0,
            vocabulary: new Set(words(`${campaign} ${adGroup}`)),
          };
          homes.set(key, home);
        }
        if (cell.matchType === 'exact') home.exact += 1;
        for (const w of words(cell.target)) home.vocabulary.add(w);
      }
    }
    for (const term of this.#terms.values()) {
      if (term.protection || isAsin(term.term) || orders(term.totals) < PROMOTE_MIN_ORDERS)
        continue;
      const text = sameKeyword(term.term);
      if (exact.has(text)) continue;
      // "dog bed" and "dog beds" would be the same keyword twice. The one with more orders is added.
      const twin = found.get(text);
      if (twin && twin.evidence.totals.ordersMilli >= term.totals.ordersMilli) continue;
      const places = [...term.places.values()].filter((p) => p.totals.clicks > 0);
      const result = this.#judge(places, term.totals, term.settled, 'target', 'earns');
      if (!result || result.evidence.confidence < this.#settings.changeConfidence) continue;
      const { evidence, belief } = result;
      if (evidence.confidence < PROMOTE_CONFIDENCE) continue;
      const best = places.toSorted((a, b) => b.totals.ordersMilli - a.totals.ordersMilli)[0];
      if (!best) continue;

      const wanted = new Set(words(`${term.term} ${best.campaign} ${best.adGroup}`));
      let home: { campaign: string; adGroup: string; adProduct: string } | null = null;
      let bestScore = 0;
      for (const h of homes.values()) {
        if (h.adProduct !== best.adProduct) continue;
        let score = 0;
        for (const w of wanted) if (h.vocabulary.has(w)) score += 1;
        if (score === 0) continue;
        // An ad group that already holds exact keywords always wins over one that doesn't.
        if (h.exact > 0) score += 1000;
        if (h.campaign === best.campaign) score += 1;
        if (score > bestScore) {
          bestScore = score;
          home = h;
        }
      }
      const cpc = clickCost(term.totals);
      const worth = beliefMean(belief) * evidence.allowedCostPerOrderMicros;
      const bid = this.#roundBid(
        Math.min(Math.max(worth, cpc), cpc * (1 + this.#settings.maxBidRaise)),
      );
      const via = [...new Set(places.flatMap((p) => p.cells.map((c) => c.matchType)))]
        .map(
          (m) =>
            ({
              exact: 'exact',
              phrase: 'phrase match',
              broad: 'broad match',
              auto: 'automatic targeting',
              product: 'product targeting',
              unknown: 'other targeting',
            })[m],
        )
        .join(' and ');
      found.set(text, {
        ...this.#base(),
        key: this.#key('promote', term.term),
        kind: 'promote',
        subject: term.term,
        reason: promoteReason(evidence, this.#settingsFor(places), this.#data.currency, via),
        stakeMicros: term.totals.costMicros,
        weeklyMicros: this.#weekly(term.totals.costMicros),
        evidence,
        places: places.map(toPlace).sort(byCost),
        action: {
          type: 'keyword',
          text: term.term,
          campaign: home?.campaign ?? '',
          adGroup: home?.adGroup ?? '',
          adProduct: best.adProduct,
          bidMicros: bid,
          blockSource: this.#can.blockSourceOnPromote,
          sources: places.map(({ campaign, adGroup, adProduct }) => ({
            campaign,
            adGroup,
            adProduct,
          })),
        },
      });
    }
    for (const s of found.values()) this.suggestions.push(s);
  }

  #weekly(micros: number): number {
    return Math.round((micros * 7) / (this.#data.last - this.#data.first + 1));
  }

  #roundBid(micros: number): number {
    const step = 10 ** (6 - minorDigits(this.#data.currency));
    return Math.max(step, Math.round(micros / step) * step);
  }

  /**
   * Bids are set per keyword, so its searches are judged together. A cut leaves out the searches suggested
   * for blocking, so the keyword isn't punished for them twice. A raise counts them, because nobody has
   * agreed to block them yet.
   */
  #findBids(): void {
    const protect = createProtector(this.#settings.brandTerms, this.#settings.protectedTerms);
    const targets = new Map<
      string,
      { cell: Cell; place: PlaceData; whole: PlaceData; blocked: number; suggested: number }
    >();
    for (const cell of this.#data.cells.values()) {
      if (!this.#can.bidMatchTypes.includes(cell.matchType) || cell.target === '') continue;
      const key = bidKey(cell.campaign, cell.adGroup, cell.target, cell.matchType);
      let entry = targets.get(key);
      if (!entry) {
        const empty = (): PlaceData => ({
          campaign: cell.campaign,
          adGroup: cell.adGroup,
          adProduct: cell.adProduct,
          cells: [],
          totals: emptyTotals(),
          settled: 0,
        });
        entry = { cell, blocked: 0, suggested: 0, place: empty(), whole: empty() };
        targets.set(key, entry);
      }
      if (this.#alreadyBlocked(cell.term, cell)) {
        entry.blocked += cell.totals.costMicros;
        continue;
      }
      const settled = settledClicks(cell, this.#data.last, this.#settings.settlingDays);
      const suggested = this.#blocked.has(joinKey(cell.term, cell.campaign, cell.adGroup));
      if (suggested) entry.suggested += cell.totals.costMicros;
      for (const side of suggested ? [entry.whole] : [entry.place, entry.whole]) {
        side.cells.push(cell);
        addTo(side.totals, cell.totals);
        side.settled += settled;
      }
    }
    for (const [key, { cell, place: kept, whole, blocked, suggested }] of targets) {
      if (this.#known.restingBids?.has(key) || protect(cell.target)) continue;
      const cutting =
        kept.settled >= this.#settings.minClicksToBlock
          ? this.#judge([kept], kept.totals, kept.settled, 'target', 'loses')
          : null;
      const cut =
        cutting !== null && cutting.evidence.confidence >= this.#settings.changeConfidence;
      const place = cut ? kept : whole;
      const { totals, settled } = place;
      if (settled < this.#settings.minClicksToBlock) continue;
      const losing = cut ? cutting : this.#judge([place], totals, settled, 'target', 'loses');
      if (!losing) continue;
      const raise =
        !cut &&
        1 - losing.evidence.confidence >= this.#settings.changeConfidence &&
        orders(totals) >= 3;
      if (!cut && !raise) continue;
      const result = cut ? losing : this.#judge([place], totals, settled, 'target', 'earns');
      if (!result || result.evidence.confidence < this.#settings.changeConfidence) continue;
      const ideal = beliefMean(result.belief) / result.evidence.neededRate - 1;
      const change = Math.max(
        -this.#settings.maxBidCut,
        Math.min(this.#settings.maxBidRaise, ideal),
      );
      if (cut ? change > -0.05 : change < 0.05) continue;
      const current = this.#known.bids?.get(key) ?? null;
      const base = current ?? clickCost(totals);
      const next = this.#roundBid(base * (1 + change));
      if (next === current) continue;
      const leftOut = { blocked, suggested: cut ? suggested : 0 };
      const leftOutMicros = leftOut.blocked + leftOut.suggested;
      this.suggestions.push({
        ...this.#base(),
        key: this.#key('bid', key),
        kind: 'bid',
        subject: cell.target,
        reason: bidReason(
          result.evidence,
          this.#settingsFor([place]),
          this.#data.currency,
          next / base - 1,
          leftOut,
          change === -this.#settings.maxBidCut || change === this.#settings.maxBidRaise,
        ),
        stakeMicros: totals.costMicros,
        weeklyMicros: Math.round(this.#weekly(totals.costMicros) * Math.abs(next / base - 1)),
        evidence: leftOutMicros > 0 ? { ...result.evidence, leftOutMicros } : result.evidence,
        places: [toPlace(place)],
        action: {
          type: 'bid',
          campaign: cell.campaign,
          adGroup: cell.adGroup,
          adProduct: cell.adProduct,
          target: cell.target,
          matchType: cell.matchType,
          fromMicros: current,
          toMicros: next,
        },
      });
    }
  }

  #listProtected(): void {
    for (const term of this.#terms.values()) {
      if (!term.protection) continue;
      this.protectedItems.push({
        ...this.#base(),
        term: term.term,
        kind: term.protection.kind,
        entry: term.protection.entry,
        totals: term.totals,
      });
    }
  }

  #summarise(judgeable: boolean): AccountSummary {
    const totals = { ...this.#unnamed };
    let noOrder = 0;
    let brand = 0;
    for (const term of this.#terms.values()) {
      addTo(totals, term.totals);
      if (term.totals.ordersMilli === 0) noOrder += term.totals.costMicros;
      if (term.protection?.kind === 'brand') brand += term.totals.costMicros;
    }
    let waste = 0;
    for (const place of this.#wasted) waste += place.totals.costMicros;
    return {
      ...this.#base(),
      from: this.#from,
      to: this.#to,
      totals,
      noOrderMicros: noOrder,
      wasteMicros: waste,
      brandMicros: brand,
      unnamedMicros: this.#unnamed.costMicros,
      conversionRate: this.#baseline.rate,
      deadShare: this.#baseline.mix.dead,
      priorWeight: this.#baseline.mix.weight,
      terms: this.#terms.size,
      judgeable,
    };
  }
}

export interface AnalyseOptions {
  /** What is already set up in each account, by accountKey(). */
  readonly known?: ReadonlyMap<string, Known>;
  readonly capabilities?: Record<Fact['platform'], Capability>;
  readonly rules?: readonly Rule[];
}

function applyRules(suggestions: Suggestion[], rules: readonly Rule[]): Suggestion[] {
  const leave = rules.filter((r) => r.effect === 'leave');
  const ready = rules.filter((r) => r.effect === 'ready');
  if (leave.length === 0 && ready.length === 0) return suggestions;
  const kept = suggestions.filter((s) => !leave.some((r) => ruleMatches(r, subjectOf(s))));
  const keys = new Set(kept.map((s) => s.key));
  return kept.map((s) => {
    const match = ready.find((r) => ruleMatches(r, subjectOf(s)));
    // Without the word block that covered it, a search has to stand on its own again.
    const { coveredBy, ...rest } = s;
    return {
      ...rest,
      ...(coveredBy && keys.has(coveredBy) ? { coveredBy } : {}),
      ...(match ? { readyBy: match.name } : {}),
    };
  });
}

/** Runs the whole analysis for one client. Accounts are judged separately and never added together. */
export function analyse(
  source: Iterable<Fact> | Collector,
  settings: ClientSettings,
  options: AnalyseOptions = {},
): AnalysisResult {
  const collector = source instanceof Collector ? source : new Collector().addAll(source);
  const capabilities = options.capabilities ?? CAPABILITIES;
  const rules = options.rules ?? [];
  const runs = [...collector.accounts].map(([key, data]) => ({
    data,
    run: new AccountAnalysis(
      data,
      settings,
      options.known?.get(key) ?? {},
      capabilities[data.platform],
      rules,
    ),
  }));
  return {
    engineVersion: ENGINE_VERSION,
    accounts: runs.map((r) => r.run.summary),
    suggestions: applyRules(
      runs.flatMap((r) => r.run.suggestions),
      rules,
    ),
    watch: runs.flatMap((r) => r.run.watch),
    protectedItems: runs.flatMap((r) => r.run.protectedItems),
    drift: runs.flatMap((r) => findDrift(r.data)),
    overlaps: runs.flatMap((r) => r.run.overlaps),
  };
}
