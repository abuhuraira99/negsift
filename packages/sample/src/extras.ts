import { addDays, formatDay, money, toDecimal } from '@negsift/engine';
import type { Day, Fact } from '@negsift/engine';
import { writeCsv } from '@negsift/formats';
import type { SampleFile } from './files.ts';
import { Random } from './random.ts';
import type { World } from './world.ts';

/** The files beside the search terms, for the same shop and the same weeks, each with something to find. */

const file = (name: string, rows: readonly (readonly string[])[]): SampleFile => ({
  name,
  type: 'text/csv',
  bytes: new TextEncoder().encode(writeCsv(rows)),
});
const cash = (micros: number, currency: string): string =>
  toDecimal(money(Math.round(micros / 10_000) * 10_000, currency));
const sum = (list: readonly Fact[], pick: (f: Fact) => number): number =>
  list.reduce((n, f) => n + pick(f), 0);

export interface TrackingFiles {
  readonly orders: SampleFile;
  readonly analytics: SampleFile;
  readonly conversions: SampleFile;
  readonly campaigns: SampleFile;
}

/**
 * Four weeks of a shop whose tracking broke twice: nothing arrived for three days, and later a second
 * tag began to count every sale again.
 */
export function trackingFiles(world: World, facts: readonly Fact[], last: Day): TrackingFiles {
  const { client, account } = world;
  const cur = account.currency;
  const rng = new Random(`tracking/${client.slug}`);
  const DAYS = 28;
  const from = addDays(last, 1 - DAYS);
  const recent = facts.filter((f) => f.day >= from);
  const fromAds = Array.from({ length: DAYS }, () => 0);
  for (const f of recent) {
    for (let i = 0; i < Math.round(f.ordersMilli / 1000); i++) {
      const at =
        (Date.parse(f.day) - Date.parse(from)) / 86_400_000 + rng.int(0, Math.max(0, f.days - 1));
      if (at < DAYS) fromAds[at] = (fromAds[at] ?? 0) + 1;
    }
  }
  const orders: string[][] = [];
  const seen: string[][] = [];
  const counted: string[][] = [];
  let number = 10_412;
  const usual =
    sum(recent, (f) => f.salesMicros) /
    Math.max(
      1,
      sum(recent, (f) => f.ordersMilli),
    );
  for (let d = 0; d < DAYS; d++) {
    const day = addDays(from, d);
    const ads = fromAds[d] ?? 0;
    let value = 0;
    for (let i = 0; i < ads + rng.int(11, 19); i++) {
      const id = `#${number++}`;
      const goods = usual * 1000 * rng.spread(1, 0.3);
      const total = goods * 1.08 + (goods > 45e6 ? 0 : 5_900_000);
      if (i < ads) value += total;
      const cancelled = i >= ads && rng.chance(0.03);
      const till = i >= ads && rng.chance(0.06);
      orders.push([
        id,
        `${day} ${String(rng.int(7, 22)).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}:00 -0500`,
        cancelled ? 'voided' : 'paid',
        cancelled ? `${day} 23:10:00 -0500` : '',
        cur,
        cash(goods, cur),
        cash(total, cur),
        rng.chance(0.03) ? cash(total, cur) : '0.00',
        till ? 'pos' : 'web',
      ]);
      if (cancelled || till || rng.chance(0.09)) continue;
      const twice = rng.chance(0.03) ? 2 : 1;
      seen.push([day, id, String(twice), cash(total * twice, cur)]);
    }
    const silent = d >= 6 && d <= 8;
    const main = silent ? 0 : ads;
    counted.push([
      day,
      'Purchase (Google & YouTube app)',
      main.toFixed(2),
      cash(silent ? 0 : value, cur),
    ]);
    if (d >= 13) counted.push([day, 'GA4 purchase', ads.toFixed(2), cash(value, cur)]);
  }
  const slug = client.slug;
  const byCampaign = Map.groupBy(recent, (f) => f.campaign);
  return {
    orders: file(`${slug}-shop-orders-${last}.csv`, [
      [
        'Name',
        'Created at',
        'Financial Status',
        'Cancelled at',
        'Currency',
        'Subtotal',
        'Total',
        'Refunded Amount',
        'Source',
      ],
      ...orders,
    ]),
    analytics: file(`${slug}-ga4-purchases-${last}.csv`, [
      ['Date', 'Transaction ID', 'Ecommerce purchases', 'Purchase revenue'],
      ...seen,
    ]),
    conversions: file(`${slug}-google-conversions-${last}.csv`, [
      ['Conversions by day'],
      [`${from} - ${last}`],
      [
        'Day',
        'Conversion action',
        'Conversions (by conv. time)',
        'Conv. value (by conv. time)',
        'Currency code',
      ],
      ...counted.map((r) => [...r, cur]),
    ]),
    campaigns: file(`${slug}-google-campaigns-${last}.csv`, [
      ['Campaign report'],
      [`${from} - ${last}`],
      ['Campaign', 'Campaign type', 'Currency code', 'Cost', 'Conversions'],
      ...[...byCampaign].map(([campaign, list]) => {
        const pmax = list[0]?.adProduct === 'Performance Max';
        // Google keeps rare searches back, and Performance Max also spends outside search.
        const hidden = pmax ? 1.46 : 1.07;
        return [
          campaign,
          pmax ? 'Performance Max' : 'Search',
          cur,
          cash(sum(list, (f) => f.costMicros) * hidden, cur),
          ((sum(list, (f) => f.ordersMilli) / 1000) * (pmax ? 1.3 : 1.03)).toFixed(2),
        ];
      }),
    ]),
  };
}

export interface AmazonFiles {
  readonly placement: SampleFile;
  readonly products: SampleFile;
  readonly purchased: SampleFile;
  readonly share: SampleFile;
  readonly budget: SampleFile;
}

/** Four weeks of Amazon's other reports: product pages that lose money, an item nobody wants, a campaign that stops early. */
export function amazonFiles(world: World, facts: readonly Fact[], last: Day): AmazonFiles {
  const { client, account } = world;
  const cur = account.currency;
  const rng = new Random(`amazon/${client.slug}`);
  const from = addDays(last, -27);
  const recent = facts.filter((f) => f.day >= from);
  const long = (d: Day): string => {
    const [n, m, y] = formatDay(d).split(' ');
    return `${m} ${n}, ${y}`;
  };
  const period = `${long(from)} - ${long(last)}`;
  const slug = `${client.slug}-amazon`;
  const value =
    sum(recent, (f) => f.salesMicros) /
    Math.max(
      1,
      sum(recent, (f) => f.ordersMilli),
    );
  const cells = (clicks: number, cost: number, orders: number, sales = orders * value * 1000) => [
    String(Math.round(clicks)),
    cash(cost, cur),
    String(Math.round(orders)),
    cash(Math.round(orders) === 0 ? 0 : sales, cur),
  ];
  const campaigns = [...Map.groupBy(recent, (f) => f.campaign)].map(([name, list]) => ({
    name,
    clicks: sum(list, (f) => f.clicks),
    cost: sum(list, (f) => f.costMicros),
    orders: sum(list, (f) => f.ordersMilli) / 1000,
  }));
  // Share of clicks, price of a click and orders per click in each place, against the campaign's average.
  const PLACES = [
    ['Top of search on-Amazon', 0.36, 1.18, 1.75],
    ['Rest of search', 0.3, 0.86, 0.95],
    ['Detail page on-Amazon', 0.34, 0.93, 0.25],
  ] as const;
  const asin = (n: number): string =>
    `B0${(913_570_000 + n * 7919).toString(36).toUpperCase()}`.padEnd(10, 'K7').slice(0, 10);
  const items = Array.from({ length: 6 }, (_, i) => asin(i + 1));
  const unsold = asin(9);
  const products = campaigns.flatMap((c, n) => {
    const [good = '', poor = ''] = [items[n % 3], items[3 + (n % 3)]];
    return [
      [cur, period, c.name, good, ...cells(c.clicks * 0.7, c.cost * 0.68, c.orders * 0.92)],
      [
        cur,
        period,
        c.name,
        poor,
        ...cells(c.clicks * 0.3, c.cost * 0.32, c.orders * (n % 3 === 1 ? 0.03 : 0.2)),
      ],
    ];
  });
  const terms = [...Map.groupBy(recent, (f) => f.term)]
    .map(([term, list]) => ({
      term,
      campaign: list[0]?.campaign ?? '',
      clicks: sum(list, (f) => f.clicks),
      cost: sum(list, (f) => f.costMicros),
      orders: sum(list, (f) => f.ordersMilli) / 1000,
    }))
    .sort((a, b) => b.orders - a.orders);
  return {
    placement: file(`${slug}-placement-${last}.csv`, [
      [
        'Budget currency',
        'Date range',
        'Campaign name',
        'Placement classification',
        'Clicks',
        'Total cost',
        'Purchases',
        'Sales',
      ],
      ...campaigns.flatMap((c) =>
        PLACES.map(([place, part, price, rate]) => [
          cur,
          period,
          c.name,
          place,
          ...cells(c.clicks * part, c.cost * part * price, c.orders * part * rate),
        ]),
      ),
    ]),
    products: file(`${slug}-advertised-products-${last}.csv`, [
      [
        'Budget currency',
        'Date range',
        'Campaign name',
        'Advertised product ID',
        'Clicks',
        'Total cost',
        'Purchases',
        'Sales',
      ],
      ...products,
    ]),
    purchased: file(`${slug}-purchased-products-${last}.csv`, [
      [
        'Budget currency',
        'Date range',
        'Campaign name',
        'Advertised product ID',
        'Converted product ID',
        'Purchases (halo)',
        'Sales (halo)',
      ],
      ...campaigns.map((c, n) => [
        cur,
        period,
        c.name,
        items[3 + (n % 3)] ?? '',
        n % 2 === 0 ? unsold : (items[n % 3] ?? ''),
        String(Math.round(c.orders * 0.12) + 2),
        cash((Math.round(c.orders * 0.12) + 2) * value * 1100, cur),
      ]),
    ]),
    share: file(`${slug}-impression-share-${last}.csv`, [
      [
        'Budget currency',
        'Date range',
        'Campaign name',
        'Search term',
        'Search term impression share',
        'Search term impression rank',
        'Clicks',
        'Total cost',
        'Purchases',
        'Sales',
      ],
      ...terms.slice(0, 60).map((t, i) => {
        const part = i % 4 === 1 ? rng.between(0.04, 0.14) : rng.between(0.3, 0.72);
        return [
          cur,
          period,
          t.campaign,
          t.term,
          `${(part * 100).toFixed(2)}%`,
          String(part < 0.2 ? rng.int(5, 11) : rng.int(1, 3)),
          ...cells(t.clicks, t.cost, t.orders),
        ];
      }),
    ]),
    budget: file(`${slug}-budget-${last}.csv`, [
      [
        'Currency',
        'Start Date',
        'End Date',
        'Campaign Name',
        'Average Time in Budget',
        'Estimated Missed Sales Range Min',
        'Clicks',
        'Spend',
        '7 Day Total Orders (#)',
        '7 Day Total Sales',
      ],
      ...campaigns.map((c, n) => {
        const on = n === 2 ? 0.61 : n === 0 ? 0.78 : 1;
        return [
          cur,
          from,
          last,
          c.name,
          `${(on * 100).toFixed(1)}%`,
          on === 1 ? '' : cash(c.orders * value * 1000 * (1 / on - 1) * 0.6, cur),
          ...cells(c.clicks, c.cost, c.orders),
        ];
      }),
    ]),
  };
}
