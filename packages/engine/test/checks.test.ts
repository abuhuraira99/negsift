import { describe, expect, it } from 'vitest';
import {
  addDays,
  checkAmazon,
  checkTracking,
  DEFAULT_SETTINGS,
  shopWeeks,
  verdictOn,
} from '../src/index.ts';
import type { ConversionDay, ExtraOf, Numbers, Purchase, ShopOrder } from '../src/index.ts';

const START = '2026-11-02';
const DAYS = 28;
const order = (over: Partial<ShopOrder> = {}): ShopOrder => ({
  id: '1',
  day: START,
  totalMicros: 54_000_000,
  goodsMicros: 45_000_000,
  refundedMicros: 0,
  cancelled: false,
  offline: false,
  ...over,
});
/** Ten orders a day with slightly different values, half of them from ads. */
const shop = (): ExtraOf<'orders'> => ({
  kind: 'orders',
  from: null,
  to: null,
  currency: 'USD',
  rows: Array.from({ length: DAYS * 10 }, (_, i) =>
    order({
      id: `#${1000 + i}`,
      day: addDays(START, Math.floor(i / 10)),
      goodsMicros: 40_000_000 + (i % 7) * 1_000_000,
      totalMicros: 49_000_000 + (i % 7) * 1_000_000,
    }),
  ),
});
const ads = (
  change: (day: number) => Partial<ConversionDay> | null = () => ({}),
  extra: ConversionDay[] = [],
): ExtraOf<'conversions'> => ({
  kind: 'conversions',
  countedOn: 'sale',
  from: null,
  to: null,
  currency: 'USD',
  rows: [
    ...Array.from({ length: DAYS }, (_, d) => {
      const over = change(d);
      return over === null
        ? []
        : [
            {
              day: addDays(START, d),
              action: 'Purchase',
              milli: 5000,
              valueMicros: 5 * (43_000_000 + (d % 5) * 100_000),
              ...over,
            },
          ];
    }).flat(),
    ...extra,
  ],
});
const analytics = (rows: Purchase[]): ExtraOf<'analytics'> => ({
  kind: 'analytics',
  from: null,
  to: null,
  currency: 'USD',
  rows,
});
const ids = (check: ReturnType<typeof checkTracking>): string[] =>
  check?.findings.map((f) => f.id) ?? [];

describe('the sales tracking check', () => {
  it('finds nothing wrong when the ads count part of the orders', () => {
    const check = checkTracking(shop(), null, ads());
    expect(ids(check)).toEqual(['holds']);
    expect(check).toMatchObject({ orders: 280, ads: 140, analytics: null });
  });
  it('finds a second purchase action that repeats the first', () => {
    const again = Array.from({ length: 14 }, (_, d) => ({
      day: addDays(START, 14 + d),
      action: 'GA4 purchase',
      milli: 5000,
      valueMicros: 215_000_000,
    }));
    const found = checkTracking(shop(), null, ads(undefined, again))?.findings[0];
    expect(found).toMatchObject({ id: 'twice-0', level: 'fault' });
    expect(found?.detail).toContain('since 16 Nov');
    expect(found?.detail).toContain('About 70 sales');
  });
  it('leaves two actions alone that count different things', () => {
    const wholesale = [2, 9, 13, 20, 26].map((d) => ({
      day: addDays(START, d),
      action: 'Wholesale order',
      milli: 1000,
      valueMicros: 300_000_000,
    }));
    expect(ids(checkTracking(shop(), null, ads(undefined, wholesale)))).not.toContain('twice-0');
  });
  it('finds days without any sale, and ignores the days still being filled in', () => {
    expect(
      ids(
        checkTracking(
          shop(),
          null,
          ads((d) => (d === 10 || d === 11 ? null : {})),
        ),
      ),
    ).toContain('silent-2026-11-12');
    expect(
      ids(
        checkTracking(
          shop(),
          null,
          ads((d) => (d >= 26 ? { milli: 0 } : {})),
        ),
      ),
    ).toEqual(['holds']);
  });
  it('does not call a quiet day a fault in a shop with few sales', () => {
    const few = ads((d) => ({
      milli: d % 3 === 0 ? 1000 : 0,
      valueMicros: 43_000_000 + d * 10_000,
    }));
    expect(ids(checkTracking(shop(), null, few))).toEqual(['holds']);
  });
  it('finds more sales than the shop had, sign-ups among the sales, fixed values and tax', () => {
    expect(
      ids(
        checkTracking(
          shop(),
          null,
          ads(() => ({ milli: 12_000 })),
        ),
      ),
    ).toContain('more-than-shop');
    const lead = [{ day: START, action: 'Newsletter sign-up', milli: 9000, valueMicros: 0 }];
    expect(ids(checkTracking(shop(), null, ads(undefined, lead)))).toContain('not-sales');
    expect(
      ids(
        checkTracking(
          shop(),
          null,
          ads(() => ({ valueMicros: 5_000_000 })),
        ),
      ),
    ).toContain('fixed-value');
    expect(
      ids(
        checkTracking(
          shop(),
          null,
          ads(() => ({ valueMicros: 0 })),
        ),
      ),
    ).toContain('no-value');
    expect(
      ids(
        checkTracking(
          shop(),
          null,
          ads((d) => ({ valueMicros: 5 * (52_000_000 + d * 10_000) })),
        ),
      ),
    ).toContain('tax-in-value');
  });
  it('matches single orders with analytics, whatever the number looks like', () => {
    const rows = shop().rows.map((o, i) => ({
      id: o.id.slice(1),
      day: o.day,
      count: i === 5 ? 2 : 1,
      valueMicros: o.totalMicros,
    }));
    expect(ids(checkTracking(shop(), analytics(rows), null))).toEqual(['repeats']);
    const most = rows.filter((_, i) => i % 3 > 0).map((r) => ({ ...r, count: 1 }));
    const missing = checkTracking(shop(), analytics(most), null)?.findings[0];
    expect(missing).toMatchObject({ id: 'missing', level: 'fault' });
    expect(missing?.examples).toContain('#1000');
    expect(
      ids(
        checkTracking(
          shop(),
          analytics([...most, { ...rows[0], id: '', count: 4 } as Purchase]),
          null,
        ),
      ),
    ).toContain('no-id');
  });
  it('leaves out till sales and cancelled orders, and says when the files share no days', () => {
    const mixed = shop();
    const rows = mixed.rows.map((o, i) => ({
      ...o,
      offline: i % 2 === 0,
      cancelled: i % 10 === 1,
    }));
    expect(checkTracking({ ...mixed, rows }, null, ads())?.orders).toBe(112);
    const later = { ...ads(), from: '2027-03-01', to: '2027-03-31' };
    expect(ids(checkTracking(shop(), null, later))).toEqual(['no-overlap']);
  });
});

const n = (clicks: number, cost: number, orders: number, sales = orders * 40): Numbers => ({
  clicks,
  costMicros: cost * 1e6,
  ordersMilli: orders * 1000,
  salesMicros: sales * 1e6,
});
const file = <T>(rows: T[]) => ({ from: null, to: null, currency: 'USD', rows });

describe("Amazon's other reports", () => {
  const settings = DEFAULT_SETTINGS; // 30% ACOS
  it('needs evidence before it calls something a loss', () => {
    const whole = n(1000, 1000, 100);
    expect(verdictOn(n(300, 300, 5), whole, settings)).toBe('loses');
    expect(verdictOn(n(6, 6, 0), whole, settings)).toBe('unclear');
    expect(verdictOn(n(300, 200, 40), whole, settings)).toBe('pays');
  });
  it('names the weak placement, and the bids that move money to the good one', () => {
    const { findings, placements } = checkAmazon(
      {
        placement: {
          kind: 'placement',
          ...file([
            { campaign: 'Beds', placement: 'Top of Search on-Amazon', ...n(400, 480, 60) },
            { campaign: 'Beds', placement: 'Detail Page on-Amazon', ...n(400, 320, 16) },
            { campaign: 'Beds', placement: 'Other on-Amazon', ...n(20, 16, 1) },
          ]),
        },
      },
      settings,
      'USD',
    );
    expect(placements.map((p) => [p.placement, p.verdict])).toEqual([
      ['Top of search', 'pays'],
      ['Product pages', 'loses'],
      ['Rest of search', 'unclear'],
    ]);
    // 50% ACOS against 30%: bids come down 40%, and two thirds more puts the top back.
    expect(findings).toHaveLength(1);
    expect(findings[0]?.fix).toContain('by 40%');
    expect(findings[0]?.fix).toContain('70% increase for top of search');
  });
  it('offers the item people buy in place of the one they click', () => {
    const { findings } = checkAmazon(
      {
        products: {
          kind: 'products',
          ...file([
            { campaign: 'Beds', product: 'B0GOOD', ...n(500, 300, 60) },
            { campaign: 'Beds', product: 'B0POOR', ...n(300, 250, 2) },
          ]),
        },
        purchased: {
          kind: 'purchased',
          ...file([
            { advertised: 'B0POOR', purchased: 'B0OTHER', ordersMilli: 9000, salesMicros: 4e8 },
          ]),
        },
      },
      settings,
      'USD',
    );
    expect(findings.map((f) => f.id)).toEqual(['product-B0POOR', 'halo-B0OTHER']);
    expect(findings[0]?.fix).toContain('advertise B0OTHER');
  });
  it('asks for more budget only where the campaign pays', () => {
    const row = { missedSalesMicros: 90e6, inBudget: 0.6 };
    const { findings } = checkAmazon(
      {
        budget: {
          kind: 'budget',
          ...file([
            { campaign: 'Good', ...row, ...n(500, 300, 60) },
            { campaign: 'Bad', ...row, ...n(500, 600, 15) },
            { campaign: 'Fine', ...row, inBudget: 0.97, ...n(500, 300, 60) },
          ]),
        },
        share: {
          kind: 'share',
          ...file([
            { term: 'small share', campaign: 'Good', share: 0.08, rank: 7, ...n(200, 100, 30) },
            { term: 'large share', campaign: 'Good', share: 0.6, rank: 1, ...n(200, 100, 30) },
          ]),
        },
      },
      settings,
      'USD',
    );
    expect(findings.map((f) => f.id).sort()).toEqual([
      'budget-Bad',
      'budget-Good',
      'share-small share',
    ]);
    expect(findings.find((f) => f.id === 'budget-Bad')?.title).toContain('fine for now');
  });
});

it('sets ad spend against everything the shop sold, week by week', () => {
  const weeks = shopWeeks(
    {
      kind: 'orders',
      ...file([
        order({ id: 'a', day: '2026-11-03' }),
        order({ id: 'b', day: '2026-11-08', refundedMicros: 20_000_000 }),
        order({ id: 'c', day: '2026-11-09', offline: true }),
        order({ id: 'd', day: '2026-11-10', cancelled: true }),
        order({ id: 'e', day: '2026-11-17' }),
      ]),
    },
    [
      { week: '2026-11-02', micros: 14_000_000 },
      { week: '2026-11-09', micros: 9_000_000 },
    ],
  );
  expect(weeks).toEqual([
    {
      week: '2026-11-02',
      salesMicros: 70_000_000,
      orders: 2,
      adMicros: 14_000_000,
      metaMicros: 0,
      newBuyers: null,
    },
    {
      week: '2026-11-09',
      salesMicros: 45_000_000,
      orders: 1,
      adMicros: 9_000_000,
      metaMicros: 0,
      newBuyers: null,
    },
  ]);
});
