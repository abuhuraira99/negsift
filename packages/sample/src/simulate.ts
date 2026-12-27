import { accountKey, addDays, negativeBlocks, weekStart, words } from '@negsift/engine';
import type { Action, Day, Fact } from '@negsift/engine';
import { Random } from './random.ts';
import type { Stream, World } from './world.ts';

/** A change the sample advertiser has uploaded. The next simulated report reacts to it. */
export interface UploadedChange {
  readonly action: Action;
  readonly on: Day;
}

const WEEKDAYS = [1.08, 1.04, 1.0, 0.98, 0.94, 0.94, 1.02];

/** How demand answers a bid change: fewer or more auctions won, at a lower or higher price. */
const CLICK_ELASTICITY = 0.8;
const COST_ELASTICITY = 0.85;

export interface SimulateOptions {
  readonly from: Day;
  readonly days: number;
  readonly grain?: 1 | 7;
  /** Days in which the planted spend jump is on. */
  readonly jumpFrom?: Day;
  readonly changes?: readonly UploadedChange[];
  readonly seed?: number | string;
}

interface Running extends Stream {
  readonly since: Day | null;
}

/** Plays the account forward day by day and returns report lines. */
export function simulate(world: World, options: SimulateOptions): Fact[] {
  const { from, days, changes = [] } = options;
  const grain = options.grain ?? world.account.grain;
  const { account } = world;
  const streams: Running[] = world.streams.map((s) => ({ ...s, since: null }));

  for (const change of changes) {
    if (change.action.type !== 'keyword') continue;
    const { action } = change;
    const text = words(action.text).join(' ');
    const sources = world.streams.filter((s) => words(s.term).join(' ') === text);
    const best = sources.toSorted((a, b) => b.clicksPerDay - a.clicksPerDay)[0];
    if (!best) continue;
    streams.push({
      ...best,
      clicksPerDay:
        sources.reduce((n, s) => n + s.clicksPerDay, 0) * (action.blockSource ? 1.05 : 0.6),
      clickCost: Math.min(best.clickCost * 1.04, action.bidMicros / 1e6),
      since: change.on,
      keyword: {
        ...best.keyword,
        id: `new-${text}`,
        campaign: action.campaign,
        adGroup: action.adGroup,
        text: action.text,
        matchType: 'exact',
        bidMicros: action.bidMicros,
      },
    });
  }

  // Whole campaigns have good and bad weeks: budgets, rivals, weather, pay days.
  const swings = new Map<string, number>();
  const swing = (campaign: string, day: Day): number => {
    const key = `${campaign}|${weekStart(day)}`;
    let value = swings.get(key);
    if (value === undefined) {
      value = new Random(`${options.seed ?? 'run'}/${account.label}/${key}`).spread(1, 0.14);
      swings.set(key, value);
    }
    return value;
  };

  const lines = new Map<string, { -readonly [K in keyof Fact]: Fact[K] }>();
  for (const [index, stream] of streams.entries()) {
    const { keyword } = stream;
    const rng = new Random(
      `${options.seed ?? 'run'}/${accountKey(account.platform, account.label, account.currency)}/${index}/${stream.term}/${from}`,
    );
    for (let d = 0; d < days; d++) {
      const day = addDays(from, d);
      if (stream.since !== null && day <= stream.since) continue;
      let volume = stream.clicksPerDay * (WEEKDAYS[d % 7] ?? 1) * swing(keyword.campaign, day);
      let cost = stream.clickCost;
      if (
        world.jump &&
        options.jumpFrom &&
        day >= options.jumpFrom &&
        world.jump.campaign === keyword.campaign
      ) {
        volume *= world.jump.factor;
      }
      for (const { action, on } of changes) {
        if (day <= on) continue;
        if (action.type === 'negative' && negativeBlocks(action, stream.term)) {
          const here = action.places.some(
            (p) =>
              p.campaign === keyword.campaign &&
              (p.adGroup === '' || p.adGroup === keyword.adGroup),
          );
          if (here) volume = 0;
        } else if (action.type === 'keyword' && action.blockSource && stream.since === null) {
          if (words(action.text).join(' ') === words(stream.term).join(' ')) volume = 0;
        } else if (
          action.type === 'bid' &&
          action.campaign === keyword.campaign &&
          action.adGroup === keyword.adGroup &&
          action.target.toLowerCase() === keyword.text.toLowerCase() &&
          action.matchType === keyword.matchType
        ) {
          const ratio = action.toMicros / (action.fromMicros ?? keyword.bidMicros);
          volume *= ratio ** CLICK_ELASTICITY;
          cost *= ratio ** COST_ELASTICITY;
        }
      }
      // Real demand is lumpier than pure chance, so each day gets its own swing.
      const clicks = rng.poisson(volume * rng.gamma(8, 1 / 8));
      if (clicks === 0) continue;
      const orders = rng.poisson(clicks * stream.rate);
      let spend = 0;
      for (let c = 0; c < clicks; c++) spend += Math.max(0.02, cost * rng.spread(1, 0.18));
      let sales = 0;
      for (let o = 0; o < orders; o++) sales += stream.orderValue * rng.spread(1, 0.22);
      const start = grain === 1 ? day : addDays(from, Math.floor(d / 7) * 7);
      const key = `${index}|${start}`;
      let line = lines.get(key);
      if (!line) {
        line = {
          platform: account.platform,
          account: account.label,
          currency: account.currency,
          adProduct: world.groups.find((g) => g.campaign === keyword.campaign)?.adProduct ?? '',
          day: start,
          days: grain === 1 ? 1 : Math.min(7, days - Math.floor(d / 7) * 7),
          campaign: keyword.campaign,
          adGroup: keyword.adGroup,
          target: keyword.text,
          matchType: keyword.matchType,
          term: stream.term,
          impressions: 0,
          clicks: 0,
          costMicros: 0,
          ordersMilli: 0,
          salesMicros: 0,
        };
        lines.set(key, line);
      }
      line.impressions += Math.max(clicks, rng.poisson(clicks / stream.clickThrough));
      line.clicks += clicks;
      line.costMicros += Math.round(spend * 100) * 10_000;
      line.ordersMilli += orders * 1000;
      line.salesMicros += Math.round(sales * 100) * 10_000;
    }
  }
  return [...lines.values()].sort((a, b) =>
    a.day < b.day ? -1 : a.day > b.day ? 1 : b.costMicros - a.costMicros,
  );
}
