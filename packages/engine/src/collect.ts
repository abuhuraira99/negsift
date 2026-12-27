import { addDays, fromEpochDay, toEpochDay } from './dates.ts';
import type { Day } from './dates.ts';
import { accountKey, joinKey } from './keys.ts';
import { normaliseTerm } from './text.ts';
import { addTo, emptyTotals } from './totals.ts';
import type { Fact, MatchType, Platform, Totals } from './types.ts';

/** The smallest unit the analysis works on: one search reaching one target in one ad group. */
export interface Cell {
  readonly term: string;
  readonly campaign: string;
  readonly adGroup: string;
  readonly adProduct: string;
  readonly target: string;
  readonly matchType: MatchType;
  readonly totals: Totals;
  /** Clicks per day for recent days only, so clicks too new to judge can be taken out later. Lines that cover several days are spread evenly. */
  recent: Map<number, number> | null;
}

/** The longest settling time a client can choose. */
const RECENT_DAYS = 14;

export interface AccountData {
  readonly platform: Platform;
  readonly account: string;
  readonly currency: string;
  readonly cells: Map<string, Cell>;
  readonly days: Map<string, Map<number, { cost: number; clicks: number; span: number }>>;
  first: number;
  last: number;
}

/**
 * Gathers report lines into cells. Memory grows with distinct searches, not with report lines,
 * so a year of daily rows costs about the same as a week of them.
 */
export class Collector {
  readonly accounts = new Map<string, AccountData>();
  readonly #names = new Map<string, string>();

  /** Equal strings share one copy. Campaign names repeat on every line of a report. */
  #share(text: string): string {
    const known = this.#names.get(text);
    if (known !== undefined) return known;
    this.#names.set(text, text);
    return text;
  }

  add(fact: Fact): void {
    const key = accountKey(fact.platform, fact.account, fact.currency);
    let data = this.accounts.get(key);
    if (!data) {
      data = {
        platform: fact.platform,
        account: fact.account,
        currency: fact.currency,
        cells: new Map(),
        days: new Map(),
        first: Infinity,
        last: -Infinity,
      };
      this.accounts.set(key, data);
    }
    const start = toEpochDay(fact.day);
    const end = start + fact.days - 1;
    if (start < data.first) data.first = start;
    if (end > data.last) data.last = end;

    const term = this.#share(normaliseTerm(fact.term));
    const cellKey = joinKey(
      term,
      fact.campaign,
      fact.adGroup,
      fact.target.toLowerCase(),
      fact.matchType,
    );
    let cell = data.cells.get(cellKey);
    if (!cell) {
      cell = {
        term,
        campaign: this.#share(fact.campaign),
        adGroup: this.#share(fact.adGroup),
        adProduct: this.#share(fact.adProduct),
        target: this.#share(fact.target),
        matchType: fact.matchType,
        totals: emptyTotals(),
        recent: null,
      };
      data.cells.set(cellKey, cell);
    }
    addTo(cell.totals, fact);
    if (fact.clicks > 0) {
      cell.recent ??= new Map();
      const share = fact.clicks / fact.days;
      for (let day = Math.max(start, end - RECENT_DAYS + 1); day <= end; day++)
        cell.recent.set(day, (cell.recent.get(day) ?? 0) + share);
      while (cell.recent.size > RECENT_DAYS) cell.recent.delete(Math.min(...cell.recent.keys()));
    }
    if (fact.days <= 7) {
      const seriesKey = joinKey(fact.campaign, fact.target);
      let series = data.days.get(seriesKey);
      if (!series) data.days.set(seriesKey, (series = new Map()));
      const slot = series.get(end);
      if (slot) {
        slot.cost += fact.costMicros;
        slot.clicks += fact.clicks;
      } else series.set(end, { cost: fact.costMicros, clicks: fact.clicks, span: fact.days });
    }
  }

  addAll(facts: Iterable<Fact>): this {
    for (const fact of facts) this.add(fact);
    return this;
  }
}

export function settledClicks(cell: Cell, last: number, settlingDays: number): number {
  if (!cell.recent || settlingDays <= 0) return cell.totals.clicks;
  let fresh = 0;
  for (const [day, clicks] of cell.recent) if (day > last - settlingDays) fresh += clicks;
  return Math.round(cell.totals.clicks - fresh);
}

export interface WeekPoint {
  readonly week: Day;
  costMicros: number;
  clicks: number;
}

/** Full 7-day blocks counted back from the last day of data, so any export weekday works. */
export function weekBlocks(data: AccountData): {
  count: number;
  indexOf: (end: number) => number;
  start: (i: number) => Day;
} {
  const count = Math.floor((data.last - data.first + 1) / 7);
  return {
    count,
    indexOf: (end) => Math.floor((data.last - end) / 7),
    start: (i) => addDays(fromEpochDay(data.last), -7 * i - 6),
  };
}
