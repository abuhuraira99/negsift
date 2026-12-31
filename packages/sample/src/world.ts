import { minorDigits } from '@negsift/engine';
import { ANY_PRODUCT } from '@negsift/formats';
import type { MatchType, Platform } from '@negsift/engine';
import { LINES } from './catalog.ts';
import type { AccountSpec, ClientSpec, ProductLine } from './catalog.ts';
import { Random } from './random.ts';

/** What was planted on purpose, and what a correct tool should do about it. */
export type Plant =
  | 'waste_term'
  | 'waste_words'
  | 'hidden_winner'
  | 'competing'
  | 'bid_too_high'
  | 'bid_too_low'
  | 'spend_jump';

export interface Keyword {
  readonly id: string;
  readonly campaign: string;
  readonly adGroup: string;
  readonly text: string;
  readonly matchType: MatchType;
  readonly bidMicros: number;
  /** Multiplies the click cost and the conversion rate of everything the keyword lets in. */
  readonly costFactor: number;
  readonly rateFactor: number;
}

export interface Group {
  readonly campaign: string;
  readonly campaignId: string;
  readonly adGroup: string;
  readonly adGroupId: string;
  readonly adProduct: string;
  readonly automatic: boolean;
}

/** One search reaching one keyword, with its true and permanent behaviour. */
export interface Stream {
  readonly term: string;
  readonly keyword: Keyword;
  readonly clicksPerDay: number;
  readonly clickCost: number;
  /** True orders per click. The engine never sees this. */
  readonly rate: number;
  readonly orderValue: number;
  readonly clickThrough: number;
}

export interface PlantedProblem {
  readonly plant: Plant;
  /** The search, word, keyword or campaign it concerns. */
  readonly subject: string;
  readonly campaign: string;
  readonly note: string;
}

export interface World {
  readonly client: ClientSpec;
  readonly account: AccountSpec;
  readonly groups: readonly Group[];
  readonly keywords: readonly Keyword[];
  readonly streams: readonly Stream[];
  readonly planted: readonly PlantedProblem[];
  /** Campaign that jumps in the final week of history, and by how much. */
  readonly jump: { readonly campaign: string; readonly factor: number } | null;
}

/** The share of the sale price the client will pay for ads. */
export const targetShare = (client: ClientSpec): number =>
  client.goal.kind === 'acos'
    ? client.goal.target
    : client.goal.kind === 'roas'
      ? 1 / client.goal.target
      : 0.3;

const SIZE = /^(?:large|small|extra large|mini|long|slim|pocket|heavy duty|\d.*)$/;

const PRODUCT_NAMES: Record<Platform, string> = {
  amazon: 'Sponsored Products',
  walmart: 'Sponsored Products',
  google: ANY_PRODUCT,
  microsoft: ANY_PRODUCT,
};

export function buildWorld(client: ClientSpec, account: AccountSpec, seed: number | string): World {
  const rng = new Random(`${seed}/${client.slug}/${account.label}`);
  const groups: Group[] = [];
  const keywords: Keyword[] = [];
  const streams: Stream[] = [];
  const planted: PlantedProblem[] = [];
  const share = targetShare(client);
  const digits = 10 ** (6 - minorDigits(account.currency));
  const id = (): string => String(rng.int(100_000_000, 999_999_999)) + String(rng.int(1000, 9999));

  const addGroup = (campaign: string, adGroup: string, automatic = false): Group => {
    const campaignId = groups.find((g) => g.campaign === campaign)?.campaignId ?? id();
    const group = {
      campaign,
      campaignId,
      adGroup,
      adGroupId: id(),
      adProduct: PRODUCT_NAMES[account.platform],
      automatic,
    };
    groups.push(group);
    return group;
  };
  const addKeyword = (
    group: Group,
    text: string,
    matchType: MatchType,
    clickCost: number,
    factors: { cost?: number; rate?: number } = {},
  ): Keyword => {
    const costFactor = factors.cost ?? 1;
    const bid = clickCost * costFactor * rng.between(1.12, 1.35);
    const keyword = {
      id: id(),
      campaign: group.campaign,
      adGroup: group.adGroup,
      text,
      matchType,
      bidMicros: Math.max(digits, Math.round((bid * 1e6) / digits) * digits),
      costFactor,
      rateFactor: factors.rate ?? 1,
    };
    keywords.push(keyword);
    return keyword;
  };

  const typical = account.lines.map((key) => {
    const line = LINES[key];
    if (!line) throw new Error(`Unknown product line ${key}`);
    return { line, clickCost: share * account.conversionRate * line.orderValue * 0.82 };
  });

  for (const { line, clickCost } of typical) {
    buildLine(line, clickCost);
  }
  buildBrand();
  if (account.pmax) buildPmax();
  const jump = buildJump();
  return { client, account, groups, keywords, streams, planted, jump };

  function stream(
    term: string,
    keyword: Keyword,
    clicksPerWeek: number,
    clickCost: number,
    rate: number,
    orderValue: number,
  ): void {
    streams.push({
      term,
      keyword,
      clicksPerDay: clicksPerWeek / 7,
      clickCost: clickCost * keyword.costFactor * rng.spread(1, 0.1),
      rate: rate * keyword.rateFactor,
      orderValue: orderValue * rng.spread(1, 0.08),
      clickThrough:
        rng.between(0.004, 0.02) *
        (account.platform === 'google' || account.platform === 'microsoft' ? 5 : 1),
    });
  }

  function buildLine(line: ProductLine, cost: number): void {
    const prefix =
      account.platform === 'google' || account.platform === 'microsoft' ? 'Search' : 'SP';
    const auto = addGroup(`${prefix} | ${line.name} | Auto`, `${line.name} auto`, true);
    const wide = addGroup(`${prefix} | ${line.name} | Broad`, `${line.name} broad`);
    const exact = addGroup(`${prefix} | ${line.name} | Exact`, `${line.name} exact`);

    const autoKeyword = addKeyword(
      auto,
      account.platform === 'amazon' ? 'close-match' : '',
      'auto',
      cost,
    );
    const heads = rng.shuffle(line.heads);
    const broad = heads
      .slice(0, 3)
      .map((h, i) => addKeyword(wide, h, i === 2 ? 'phrase' : 'broad', cost));
    const door = (): Keyword => (rng.chance(0.42) ? autoKeyword : rng.pick(broad));

    // Ordinary searches. Popularity has a long tail and true rates vary around the account's average.
    const pool = new Set<string>();
    const want = Math.round(95 * account.size);
    for (let tries = 0; pool.size < want && tries < want * 20; tries++) {
      const head = rng.pick(line.heads);
      const shape = rng.next();
      const term =
        shape < 0.45
          ? `${rng.pick(line.styles)} ${head}`
          : shape < 0.7
            ? `${head} ${rng.pick(line.uses)}`
            : `${rng.pick(line.styles)} ${head} ${rng.pick(line.uses)}`;
      pool.add(term);
    }
    const ordinary = [...pool];
    const exactTerms = new Set(ordinary.slice(0, Math.round(8 * account.size)));
    const tooHigh = new Set(rng.shuffle([...exactTerms]).slice(0, 2));
    const tooLow = new Set(rng.shuffle([...exactTerms].filter((t) => !tooHigh.has(t))).slice(0, 2));

    for (const term of ordinary) {
      const rate = account.conversionRate * rng.gamma(6, 1 / 6);
      const popularity = Math.min(rng.spread(3.2, 1.05), 60) * account.size;
      if (exactTerms.has(term)) {
        const high = tooHigh.has(term);
        const low = tooLow.has(term);
        const keyword = addKeyword(
          exact,
          term,
          'exact',
          cost,
          high ? { cost: 1.7 } : low ? { cost: 0.62 } : {},
        );
        const weekly = Math.max(popularity, 9) * (high || low ? 2.4 : 1.6);
        const steady =
          high || low
            ? account.conversionRate * rng.between(0.85, 1.1)
            : Math.max(rate, account.conversionRate * 0.8);
        stream(term, keyword, weekly, cost, steady, line.orderValue);
        if (high || low) {
          planted.push({
            plant: high ? 'bid_too_high' : 'bid_too_low',
            subject: term,
            campaign: exact.campaign,
            note: high
              ? 'Pays about 1.7 times the usual click cost'
              : 'Pays well under the usual click cost and sells as well as the rest',
          });
        }
      } else if (rng.chance(0.09)) {
        // Quietly useless: looks normal, never sells, too small for anyone to notice.
        stream(
          term,
          door(),
          popularity * 0.6,
          cost,
          account.conversionRate * 0.03,
          line.orderValue,
        );
      } else {
        const keyword = door();
        stream(term, keyword, popularity, cost, rate, line.orderValue);
        // Innocent overlap: the same search in a second campaign, selling about as well there.
        if (rng.chance(0.18)) {
          const second = keyword === autoKeyword ? rng.pick(broad) : autoKeyword;
          stream(
            term,
            second,
            popularity * rng.between(0.4, 1),
            cost,
            rate * rng.between(0.75, 1.2),
            line.orderValue,
          );
        }
      }
    }

    // Planted: searches after something else that eat real money.
    for (const term of rng.shuffle(line.offTopic).slice(0, 4)) {
      const weekly = rng.between(5, 17) * Math.max(account.size, 0.8);
      const keyword = door();
      stream(term, keyword, weekly, cost, account.conversionRate * 0.02, line.orderValue);
      if (rng.chance(0.35)) {
        const second = keyword === autoKeyword ? rng.pick(broad) : autoKeyword;
        stream(term, second, weekly * 0.5, cost, account.conversionRate * 0.02, line.orderValue);
      }
      planted.push({
        plant: 'waste_term',
        subject: term,
        campaign: keyword.campaign,
        note: 'After something the client does not sell',
      });
    }

    // Planted: a word that fails across many searches, each too small to judge alone.
    for (const word of rng.shuffle(line.deadWords).slice(0, 2)) {
      const family = rng.shuffle(
        line.heads.flatMap((h) => [
          `${word} ${h}`,
          `${h} ${word}`,
          ...rng
            .shuffle(line.styles)
            .slice(0, 3)
            .map((s) => `${s} ${h} ${word}`),
        ]),
      );
      const members = family.slice(0, rng.int(8, 14));
      for (const term of members) {
        stream(
          term,
          door(),
          rng.between(0.4, 1.9),
          cost,
          account.conversionRate * 0.02,
          line.orderValue,
        );
      }
      planted.push({
        plant: 'waste_words',
        subject: word,
        campaign: '',
        note: `${members.length} small searches with the word "${word}"`,
      });
    }

    // A trap: a family of small searches that sells slowly but still earns its keep.
    const slow = `${rng.pick(['cheap', 'best', 'uk', 'nearby', 'online'])}`;
    for (const head of line.heads) {
      for (const use of rng.shuffle(line.uses).slice(0, 2)) {
        stream(
          `${slow} ${head} ${use}`,
          door(),
          rng.between(0.5, 1.6),
          cost * 0.55,
          account.conversionRate * 0.62,
          line.orderValue,
        );
      }
    }

    // Planted: searches that sell very well but only come in through automatic or broad targeting.
    const winners = new Set<string>();
    while (winners.size < 3) {
      const styles = [rng.pick(line.styles), rng.pick(line.styles)];
      const term = `${styles.join(' ')} ${rng.pick(line.heads)}`;
      const parts = term.split(' ');
      // Nobody searches for something large and small at once.
      if (
        styles.every((s) => SIZE.test(s)) ||
        new Set(parts).size !== parts.length ||
        pool.has(term)
      )
        continue;
      winners.add(term);
    }
    for (const term of winners) {
      const keyword = door();
      stream(
        term,
        keyword,
        rng.between(7, 15) * Math.max(account.size, 0.8),
        cost,
        account.conversionRate * rng.between(1.9, 2.6),
        line.orderValue,
      );
      planted.push({
        plant: 'hidden_winner',
        subject: term,
        campaign: keyword.campaign,
        note: 'Sells about twice as often as the average search',
      });
    }

    // Planted: one search in two campaigns, good in one and poor in the other.
    const shared = new Set<string>();
    while (shared.size < 2) {
      const term = `${rng.pick(line.heads)} ${rng.pick(line.uses)} ${rng.pick(line.styles)}`;
      if (!pool.has(term) && !winners.has(term)) shared.add(term);
    }
    for (const term of shared) {
      const good = rng.pick(broad);
      const weekly = rng.between(9, 18) * Math.max(account.size, 0.8);
      stream(
        term,
        good,
        weekly,
        cost,
        account.conversionRate * rng.between(1.4, 1.9),
        line.orderValue,
      );
      stream(
        term,
        autoKeyword,
        weekly * rng.between(0.7, 1.1),
        cost * 1.15,
        account.conversionRate * rng.between(0.12, 0.3),
        line.orderValue,
      );
      planted.push({
        plant: 'competing',
        subject: term,
        campaign: auto.campaign,
        note: `Sells in "${good.campaign}" and wastes money in "${auto.campaign}"`,
      });
    }
  }

  function buildBrand(): void {
    const prefix =
      account.platform === 'google' || account.platform === 'microsoft' ? 'Search' : 'SP';
    const brand = (client.brandTerms[0] ?? client.name).toLowerCase();
    const group = addGroup(`${prefix} | Brand`, 'Brand');
    const { line, clickCost } = typical[0] as (typeof typical)[number];
    const exact = addKeyword(group, brand, 'exact', clickCost * 0.5);
    const phrase = addKeyword(group, brand, 'phrase', clickCost * 0.5);
    const head = line.heads[0] ?? '';
    const rate = account.conversionRate * 2.8;
    stream(brand, exact, 26 * account.size, clickCost * 0.5, rate, line.orderValue);
    stream(`${brand} ${head}`, phrase, 12 * account.size, clickCost * 0.5, rate, line.orderValue);
    stream(
      `${brand} reviews`,
      phrase,
      7 * account.size,
      clickCost * 0.5,
      rate * 0.25,
      line.orderValue,
    );
    // A trap: a misspelled brand that hasn't sold. Blocking it would be a mistake.
    const typo = brand.slice(0, 3) + brand.slice(4);
    stream(
      typo,
      phrase,
      9 * account.size,
      clickCost * 0.5,
      account.conversionRate * 0.05,
      line.orderValue,
    );
    for (const entry of client.protectedTerms) {
      const keyword = keywords.find((k) => k.matchType === 'broad');
      if (keyword)
        stream(
          `${entry} sale`,
          keyword,
          10 * account.size,
          clickCost,
          account.conversionRate * 0.1,
          line.orderValue,
        );
    }
  }

  /** One campaign without ad groups or keywords. It mixes good searches with ones nobody would choose. */
  function buildPmax(): void {
    const { line, clickCost } = typical[0] as (typeof typical)[number];
    const group = { ...addGroup(`PMax | ${line.name}`, ''), adProduct: 'Performance Max' };
    groups[groups.length - 1] = group;
    const all = addKeyword(group, '', 'auto', clickCost);
    const seen = new Set<string>();
    while (seen.size < 46) {
      const term = rng.chance(0.5)
        ? `${rng.pick(line.styles)} ${rng.pick(line.heads)}`
        : `${rng.pick(line.heads)} ${rng.pick(line.uses)}`;
      if (seen.has(term)) continue;
      seen.add(term);
      stream(
        term,
        all,
        Math.min(rng.spread(5, 0.8), 40),
        clickCost * 0.9,
        account.conversionRate * rng.gamma(6, 1 / 6),
        line.orderValue,
      );
    }
    for (const term of rng.shuffle(line.offTopic).slice(0, 5)) {
      stream(
        term,
        all,
        rng.between(14, 34),
        clickCost * 0.9,
        account.conversionRate * 0.02,
        line.orderValue,
      );
      planted.push({
        plant: 'waste_term',
        subject: term,
        campaign: group.campaign,
        note: 'After something the client does not sell',
      });
    }
  }

  function buildJump(): World['jump'] {
    if (rng.chance(0.35)) return null;
    const campaign = rng.pick(groups.filter((g) => g.adGroup !== 'Brand')).campaign;
    const factor = rng.between(1.35, 2.3);
    planted.push({
      plant: 'spend_jump',
      subject: campaign,
      campaign,
      note: `Spends ${factor.toFixed(1)} times its usual amount in the last week`,
    });
    return { campaign, factor };
  }
}
