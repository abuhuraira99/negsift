import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  analyse,
  compareChanges,
  createProtector,
  DEFAULT_SETTINGS,
  negativeBlocks,
  previewRule,
  ruleProblem,
} from '../src/index.ts';
import type { ClientSettings, Fact, Rule, Suggestion } from '../src/index.ts';

const START = '2026-11-02';

function fact(over: Partial<Fact>): Fact {
  return {
    platform: 'amazon',
    account: 'US',
    currency: 'USD',
    adProduct: 'SP',
    day: START,
    days: 7,
    campaign: 'Beds | Broad',
    adGroup: 'Beds',
    target: 'dog bed',
    matchType: 'broad',
    term: 'dog bed',
    impressions: 1000,
    clicks: 10,
    costMicros: 10_000_000,
    ordersMilli: 1000,
    salesMicros: 40_000_000,
    ...over,
  };
}

const SPREAD = [1, 2, 3, 4, 4, 5, 6, 7];

/** Forty ordinary searches at $1 a click. They sell between 1 and 7 times; the average is 10%. */
const history = (over: Partial<Fact> = {}): Fact[] =>
  Array.from({ length: 40 }, (_, i) =>
    fact({
      term: `bed style ${String.fromCharCode(97 + (i % 26))}${i}`,
      clicks: 40,
      costMicros: 40_000_000,
      ordersMilli: (SPREAD[i % 8] ?? 4) * 1000,
      salesMicros: (SPREAD[i % 8] ?? 4) * 40_000_000,
      ...over,
    }),
  );

const settings = (over: Partial<ClientSettings> = {}): ClientSettings => ({
  ...DEFAULT_SETTINGS,
  goal: { kind: 'acos', target: 0.3 },
  margin: 0.35,
  ...over,
});

const find = (list: readonly Suggestion[], subject: string): Suggestion | undefined =>
  list.find((s) => s.subject === subject);

describe('blocking', () => {
  it('leaves ten clicks without an order in watch when the account converts at 10%', () => {
    const facts = [
      ...history(),
      fact({ term: 'thin search', clicks: 10, ordersMilli: 0, salesMicros: 0 }),
    ];
    const result = analyse(facts, settings());
    expect(find(result.suggestions, 'thin search')).toBeUndefined();
    const watch = result.watch.find((w) => w.term === 'thin search');
    expect(watch?.clicksToDecide).toBeGreaterThan(5);
  });

  it('suggests blocking once the same search has clearly failed', () => {
    const facts = [
      ...history(),
      fact({
        term: 'free dog bed',
        clicks: 90,
        costMicros: 90_000_000,
        ordersMilli: 0,
        salesMicros: 0,
      }),
    ];
    const s = find(analyse(facts, settings()).suggestions, 'free dog bed');
    expect(s?.kind).toBe('block');
    expect(s?.evidence.confidence).toBeGreaterThan(0.95);
    expect(s?.reason).toBe(
      'Spent $90.00 on 90 clicks with no orders, where 9.0 would be normal for this ad group.',
    );
  });

  it('needs more clicks where sales are rare', () => {
    const term = {
      term: 'slow seller',
      clicks: 40,
      costMicros: 40_000_000,
      ordersMilli: 0,
      salesMicros: 0,
    };
    const common = analyse([...history(), fact(term)], settings());
    const rare = analyse(
      [
        ...history({
          clicks: 400,
          costMicros: 400_000_000,
          ordersMilli: 4000,
          salesMicros: 1_600_000_000,
        }),
        fact(term),
      ],
      settings(),
    );
    const sure = (r: typeof common): number =>
      find(r.suggestions, 'slow seller')?.evidence.confidence ??
      r.watch.find((w) => w.term === 'slow seller')?.confidence ??
      0;
    expect(sure(common)).toBeGreaterThan(sure(rare));
  });

  it('never blocks brand or protected searches, even misspelled ones', () => {
    const bad = { clicks: 200, costMicros: 200_000_000, ordersMilli: 0, salesMicros: 0 };
    const facts = [
      ...history(),
      fact({ term: 'harborline bed', ...bad }),
      fact({ term: 'harbor line bed', ...bad }),
      fact({ term: 'harbrline bed', ...bad }),
      fact({ term: 'orthopedic bed for seniors', ...bad }),
    ];
    const result = analyse(
      facts,
      settings({ brandTerms: ['Harborline'], protectedTerms: ['orthopedic'] }),
    );
    expect(result.suggestions.filter((s) => s.action.type === 'negative')).toEqual([]);
    expect(result.protectedItems).toHaveLength(4);
  });

  it('judges nothing when the account has almost no orders', () => {
    const facts = history({ ordersMilli: 0, salesMicros: 0 });
    const result = analyse(facts, settings());
    expect(result.accounts[0]?.judgeable).toBe(false);
    expect(result.suggestions).toEqual([]);
  });

  it('skips searches an existing negative already stops', () => {
    const facts = [
      ...history(),
      fact({
        term: 'free dog bed',
        clicks: 90,
        costMicros: 90_000_000,
        ordersMilli: 0,
        salesMicros: 0,
      }),
    ];
    const known = new Map([
      [
        'amazon\u001fUS\u001fUSD',
        {
          negatives: [
            { campaign: 'Beds | Broad', adGroup: '', text: 'free', match: 'phrase' as const },
          ],
        },
      ],
    ]);
    expect(find(analyse(facts, settings(), { known }).suggestions, 'free dog bed')).toBeUndefined();
  });

  it('does not count clicks from the last few days as failures', () => {
    const daily = history().map((f) => ({ ...f, days: 1, day: addDays(START, -20) }));
    const fresh = Array.from({ length: 3 }, (_, i) =>
      fact({
        term: 'new push',
        days: 1,
        day: addDays(START, -i),
        clicks: 30,
        costMicros: 30_000_000,
        ordersMilli: 0,
        salesMicros: 0,
      }),
    );
    expect(find(analyse([...daily, ...fresh], settings()).suggestions, 'new push')).toBeUndefined();
    expect(
      find(analyse([...daily, ...fresh], settings({ settlingDays: 0 })).suggestions, 'new push')
        ?.kind,
    ).toBe('block');
  });
});

describe('word patterns', () => {
  const thin = Array.from({ length: 12 }, (_, i) =>
    fact({
      term: `diy bed plan ${i}x`,
      clicks: 9,
      costMicros: 9_000_000,
      ordersMilli: 0,
      salesMicros: 0,
    }),
  );

  it('finds a word that fails across many small searches', () => {
    const result = analyse([...history(), ...thin], settings());
    const s = result.suggestions.find((x) => x.kind === 'block_phrase');
    expect(s?.subject).toMatch(/diy|plan/);
    expect(s?.members).toHaveLength(12);
    expect(result.suggestions.filter((x) => x.kind === 'block')).toEqual([]);
  });

  it('drops the word if the searches with it sell', () => {
    const sold = fact({
      term: 'diy bed plan kit',
      clicks: 5,
      costMicros: 5_000_000,
      ordersMilli: 3000,
    });
    const result = analyse([...history(), ...thin, sold], settings());
    expect(result.suggestions.filter((x) => x.kind === 'block_phrase')).toEqual([]);
  });

  it('never offers a phrase that would stop a live keyword or a protected search', () => {
    const live = fact({ term: 'bed frame', target: 'diy bed plan', matchType: 'phrase' });
    expect(
      analyse([...history(), ...thin, live], settings()).suggestions.filter(
        (x) => x.kind === 'block_phrase',
      ),
    ).toEqual([]);
    const guarded = settings({ protectedTerms: ['diy bed plan'] });
    expect(
      analyse([...history(), ...thin], guarded).suggestions.filter(
        (x) => x.kind === 'block_phrase',
      ),
    ).toEqual([]);
  });
});

describe('promoting, bids and competing campaigns', () => {
  const winner = {
    clicks: 40,
    costMicros: 40_000_000,
    ordersMilli: 9000,
    salesMicros: 360_000_000,
  };

  it('promotes a proven search and picks a home for it', () => {
    const facts = [
      ...history(),
      fact({
        campaign: 'Beds | Exact',
        adGroup: 'Beds exact',
        target: 'round dog bed',
        matchType: 'exact',
        term: 'round dog bed',
      }),
      fact({
        campaign: 'Beds | Auto',
        adGroup: 'Auto',
        target: 'close-match',
        matchType: 'auto',
        term: 'washable dog bed',
        ...winner,
      }),
    ];
    const s = find(analyse(facts, settings()).suggestions, 'washable dog bed');
    expect(s?.kind).toBe('promote');
    expect(s?.action).toMatchObject({
      type: 'keyword',
      campaign: 'Beds | Exact',
      blockSource: true,
    });
    if (s?.action.type === 'keyword') expect(s.action.bidMicros).toBeLessThanOrEqual(1_150_000);
  });

  it('does not promote a search that is already an exact keyword', () => {
    const facts = [
      ...history(),
      fact({ target: 'washable dog bed', matchType: 'exact', term: 'washable dog bed' }),
      fact({ term: 'washable dog bed', ...winner }),
    ];
    expect(
      analyse(facts, settings()).suggestions.filter(
        (x) => x.kind === 'promote' && x.subject === 'washable dog bed',
      ),
    ).toEqual([]);
  });

  it('cuts a bid by no more than the client allows and records the current bid', () => {
    const facts = [
      ...history(),
      fact({
        target: 'cheap bed',
        matchType: 'exact',
        term: 'cheap bed',
        clicks: 200,
        costMicros: 400_000_000,
        ordersMilli: 8000,
        salesMicros: 320_000_000,
      }),
    ];
    const known = new Map([
      [
        'amazon\u001fUS\u001fUSD',
        { bids: new Map([['Beds | Broad\u001fBeds\u001fcheap bed\u001fexact', 2_200_000]]) },
      ],
    ]);
    const s = analyse(facts, settings(), { known }).suggestions.find(
      (x) => x.kind === 'bid' && x.subject === 'cheap bed',
    );
    expect(s?.action).toMatchObject({ fromMicros: 2_200_000, toMicros: 1_540_000 });
  });

  it('keeps a search in the campaign that earns and blocks it in the one that does not', () => {
    const facts = [
      ...history(),
      fact({
        campaign: 'A',
        adGroup: 'a',
        target: 'memory foam',
        matchType: 'phrase',
        term: 'memory foam dog bed',
        ...winner,
      }),
      fact({
        campaign: 'B',
        adGroup: 'b',
        target: 'foam',
        term: 'memory foam dog bed',
        clicks: 60,
        costMicros: 90_000_000,
        ordersMilli: 1000,
        salesMicros: 40_000_000,
      }),
    ];
    const result = analyse(facts, settings());
    const s = result.suggestions.find((x) => x.kind === 'compete');
    expect(s?.action).toMatchObject({ places: [{ campaign: 'B', adGroup: 'b' }] });
    expect(result.overlaps[0]).toMatchObject({ term: 'memory foam dog bed', outcome: 'suggested' });
  });
});

describe('separation', () => {
  it('never lets one account or currency change another', () => {
    const us = [
      ...history(),
      fact({
        term: 'free dog bed',
        clicks: 90,
        costMicros: 90_000_000,
        ordersMilli: 0,
        salesMicros: 0,
      }),
    ];
    const uk = history({ account: 'UK', currency: 'GBP' });
    const alone = analyse(us, settings());
    const both = analyse([...us, ...uk], settings());
    expect(both.accounts).toHaveLength(2);
    expect(both.suggestions.filter((s) => s.currency === 'USD')).toEqual(alone.suggestions);
  });

  it('gives the same answer whatever order the lines arrive in', () => {
    const facts = [
      ...history(),
      fact({
        term: 'free dog bed',
        clicks: 90,
        costMicros: 90_000_000,
        ordersMilli: 0,
        salesMicros: 0,
      }),
    ];
    const expected = analyse(facts, settings()).suggestions;
    fc.assert(
      fc.property(fc.shuffledSubarray(facts, { minLength: facts.length }), (shuffled) => {
        const got = analyse(shuffled, settings()).suggestions;
        expect(got.map((s) => [s.key, s.reason])).toEqual(expected.map((s) => [s.key, s.reason]));
      }),
      { numRuns: 20 },
    );
  });

  it('gains confidence as failed clicks add up', () => {
    let previous = 0;
    for (const clicks of [20, 40, 80, 160]) {
      const r = analyse(
        [
          ...history(),
          fact({ term: 'zz', clicks, costMicros: clicks * 1e6, ordersMilli: 0, salesMicros: 0 }),
        ],
        settings(),
      );
      const p =
        find(r.suggestions, 'zz')?.evidence.confidence ??
        r.watch.find((w) => w.term === 'zz')?.confidence ??
        0;
      expect(p).toBeGreaterThan(previous);
      previous = p;
    }
  });
});

describe('drift', () => {
  const weeks = (costs: number[]): Fact[] =>
    costs.map((c, i) => fact({ day: addDays(START, i * 7), clicks: c, costMicros: c * 1e6 }));

  it('flags a week far outside the normal range and says what moved', () => {
    const [alert] = analyse(weeks([100, 104, 97, 101, 190]), settings()).drift;
    expect(alert?.reason).toBe(
      'Weekly spend went up 89%, from $100.50 to $190.00: clicks up 89%, cost per click up 0%.',
    );
  });

  it('stays quiet for ordinary movement and for short histories', () => {
    expect(analyse(weeks([100, 112, 95, 104, 118]), settings()).drift).toEqual([]);
    expect(analyse(weeks([100, 300]), settings()).drift).toEqual([]);
  });
});

describe('rules', () => {
  const thin = fact({
    term: 'cat bed',
    clicks: 14,
    costMicros: 14_000_000,
    ordersMilli: 0,
    salesMicros: 0,
  });
  const block: Rule = {
    id: '1',
    name: 'No cats',
    effect: 'block',
    when: { contains: ['cat'], maxOrders: 0 },
  };

  it('raises what the client asked for and says which rule did it', () => {
    const s = find(
      analyse([...history(), thin], settings(), { rules: [block] }).suggestions,
      'cat bed',
    );
    expect(s?.rule).toBe('No cats');
  });

  it('cannot reach protected searches', () => {
    const result = analyse([...history(), thin], settings({ protectedTerms: ['cat bed'] }), {
      rules: [block],
    });
    expect(find(result.suggestions, 'cat bed')).toBeUndefined();
  });

  it('ignores a spend condition in another currency', () => {
    const rule: Rule = {
      id: '2',
      name: 'x',
      effect: 'block',
      when: { minSpend: { micros: 1, currency: 'GBP' } },
    };
    expect(
      find(analyse([...history(), thin], settings(), { rules: [rule] }).suggestions, 'cat bed'),
    ).toBeUndefined();
  });

  it('refuses rules that would match everything', () => {
    expect(ruleProblem({ id: '3', name: 'x', effect: 'block', when: {} })).toBeTruthy();
    expect(ruleProblem(block)).toBeNull();
  });

  it('previews on past data only and reports what came next', () => {
    const facts = [
      ...history(),
      thin,
      ...history().map((f) => ({ ...f, day: addDays(START, 28) })),
      fact({
        term: 'cat bed',
        day: addDays(START, 28),
        clicks: 9,
        costMicros: 9_000_000,
        ordersMilli: 2000,
        salesMicros: 80_000_000,
      }),
    ];
    const preview = previewRule(facts, settings(), block);
    expect(preview?.added).toHaveLength(1);
    expect(preview?.added[0]?.afterwards).toMatchObject({
      costMicros: 9_000_000,
      ordersMilli: 2000,
    });
  });
});

describe('before and after', () => {
  const change = {
    id: 'c1',
    platform: 'amazon' as const,
    account: 'US',
    currency: 'USD',
    appliedOn: '2026-11-16',
    action: {
      type: 'negative' as const,
      match: 'exact' as const,
      text: 'free dog bed',
      places: [{ campaign: 'Beds | Broad', adGroup: 'Beds', adProduct: 'SP' }],
    },
  };
  const daily = (term: string, from: number, to: number): Fact[] =>
    Array.from({ length: to - from + 1 }, (_, i) =>
      fact({
        term,
        day: addDays('2026-11-16', from + i),
        days: 1,
        clicks: 3,
        costMicros: 3_000_000,
      }),
    );

  it('sees that spending stopped, and leaves the upload day out', () => {
    const [c] = compareChanges(
      [...daily('free dog bed', -14, 0), ...daily('other', -14, 14)],
      [change],
    );
    expect(c?.outcome).toBe('stopped');
    expect(c?.before.totals.costMicros).toBe(42_000_000);
    expect(c?.after.days).toBe(14);
  });

  it('compares whole weeks when the reports are weekly, wherever the upload fell', () => {
    const week = (from: number, clicks: number): Fact =>
      fact({
        term: 'free dog bed',
        day: addDays('2026-11-16', from),
        days: 7,
        clicks,
        costMicros: clicks * 1e6,
      });
    // Weeks end on the upload day itself.
    const [edge] = compareChanges(
      [week(-13, 20), week(-6, 30), fact({ day: addDays('2026-11-16', 1) })],
      [change],
    );
    expect(edge).toMatchObject({ outcome: 'stopped', before: { days: 7 }, after: { days: 7 } });
    expect(edge?.before.totals.clicks).toBe(30);
    // The upload is in the middle of a week, so that week is left out of both sides.
    const [middle] = compareChanges([week(-10, 20), week(-3, 30), week(4, 5)], [change]);
    expect(middle?.before.totals.clicks).toBe(20);
    expect(middle?.after.totals.clicks).toBe(5);
    expect(middle?.outcome).toBe('reduced');
  });

  it('notices when the search keeps spending', () => {
    const [c] = compareChanges(daily('free dog bed', -14, 14), [change]);
    expect(c?.outcome).toBe('still_spending');
  });

  it('waits for a full week of new data', () => {
    const [c] = compareChanges(daily('free dog bed', -14, 5), [change]);
    expect(c?.outcome).toBe('waiting');
  });
});

describe('text matching', () => {
  it('follows exact and phrase negative rules', () => {
    expect(negativeBlocks({ text: 'dog bed', match: 'exact' }, 'Dog  Bed')).toBe(true);
    expect(negativeBlocks({ text: 'dog bed', match: 'exact' }, 'big dog bed')).toBe(false);
    expect(negativeBlocks({ text: 'dog bed', match: 'phrase' }, 'big dog bed')).toBe(true);
    expect(negativeBlocks({ text: 'dog bed', match: 'phrase' }, 'dog big bed')).toBe(false);
    expect(negativeBlocks({ text: 'cat', match: 'phrase' }, 'category')).toBe(false);
  });

  it('does not treat ordinary words as a short brand', () => {
    const protect = createProtector(['Koru'], []);
    expect(protect('koru lamp')?.kind).toBe('brand');
    expect(protect('korn lamp')).toBeNull();
  });
});
