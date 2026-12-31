import type {
  BudgetRow,
  CampaignCost,
  ConversionDay,
  Day,
  Extra,
  ExtraKind,
  CostRow,
  MetaRow,
  Numbers,
  PlacementRow,
  ProductRow,
  Purchase,
  PurchasedRow,
  ShareRow,
  ShopOrder,
} from '@negsift/engine';
import { openTable } from './import.ts';
import { headerKey } from './spec.ts';
import {
  currencyIn,
  inferDateOrder,
  inferDecimalMark,
  isEmptyCell,
  parseDay,
  parseScaled,
} from './values.ts';

/**
 * Reads the reports beside the search terms. Column names and sources are in docs/formats/extras.md.
 * Downloads differ by account, language and date, so columns are found by name and never by position.
 */
const NAMES = {
  day: ['Day', 'Date', 'Created at', 'Paid at', 'Processed at'],
  startDay: ['Start date'],
  endDay: ['End date'],
  period: ['Date range'],
  id: ['Name', 'Order', 'Order number', 'Order name', 'Order ID', 'Id'],
  transaction: ['Transaction ID', 'Transaction_id'],
  total: ['Total', 'Total price', 'Order total', 'Total sales', 'Gross sales'],
  subtotal: ['Subtotal', 'Subtotal price', 'Order subtotal'],
  refunded: ['Refunded amount', 'Total refunded'],
  cancelled: ['Cancelled at', 'Canceled at'],
  financial: ['Financial status', 'Payment status'],
  source: ['Source', 'Sales channel', 'Channel'],
  purchases: ['Ecommerce purchases', 'Purchases', 'Transactions'],
  revenue: ['Purchase revenue', 'Total revenue', 'Ecommerce revenue', 'Item revenue'],
  action: ['Conversion action', 'Conversion name', 'Conversion action name'],
  conversionsBySale: ['Conversions (by conv. time)', 'Conversions (by conversion time)'],
  conversions: ['Conversions', 'Conv.'],
  valueBySale: ['Conv. value (by conv. time)', 'Conversion value (by conversion time)'],
  value: ['Conv. value', 'Conversion value', 'Total conv. value'],
  campaign: ['Campaign', 'Campaign name'],
  campaignType: ['Campaign type'],
  placement: ['Placement', 'Placement classification'],
  asin: ['Advertised ASIN', 'Advertised product ID', 'Promoted ASIN', 'Advertised product'],
  sku: ['Advertised SKU', 'Promoted SKU'],
  purchasedAsin: ['Purchased ASIN', 'Converted product ID', 'Converted ASIN', 'Converted product'],
  otherOrders: ['7 Day Other SKU Orders (#)', '14 Day Other SKU Orders (#)', 'Purchases (halo)'],
  otherSales: ['7 Day Other SKU Sales', '14 Day Other SKU Sales', 'Sales (halo)'],
  term: ['Customer search term', 'Search term'],
  share: ['Search term impression share', 'Impression share'],
  rank: ['Search term impression rank', 'Impression rank'],
  inBudget: ['Average time in budget', 'Avg. time in budget', 'Time in budget'],
  missedSales: ['Estimated missed sales range min', 'Est. missed sales range min'],
  clicks: ['Clicks'],
  email: ['Email', 'Customer email', 'Customer ID', 'Customer'],
  metaSpend: ['Amount spent'],
  metaAd: ['Ad name'],
  metaClicks: ['Link clicks', 'Outbound clicks', 'Clicks (all)', 'Clicks'],
  metaPurchases: ['Purchases', 'Website purchases', 'Meta purchases', 'Results'],
  metaValue: [
    'Purchases conversion value',
    'Website purchases conversion value',
    'Meta purchase conversion value',
    'Purchase conversion value',
  ],
  metaDay: ['Day', 'Date', 'Reporting starts'],
  metaEnd: ['Reporting ends'],
  impressions: ['Impressions'],
  item: ['ASIN', 'SKU', 'Variant SKU', 'Product', 'Product ID', 'Seller SKU'],
  unitCost: ['Cost per item', 'Unit cost', 'Landed cost', 'COGS', 'Product cost', 'Cost of goods'],
  unitFees: ['Fees', 'Fees per unit', 'Amazon fees', 'Marketplace fees'],
  unitPrice: ['Price', 'Variant price', 'Selling price'],
  cost: ['Spend', 'Total cost', 'Cost'],
  orders: ['7 Day Total Orders (#)', '14 Day Total Orders (#)', 'Purchases', 'Orders'],
  sales: ['7 Day Total Sales', '14 Day Total Sales', 'Sales'],
  currency: ['Currency', 'Currency code', 'Budget currency'],
} as const satisfies Record<string, readonly string[]>;
type Name = keyof typeof NAMES;

/** What tells each file apart, most telling first. A search term report must never be taken for one of these. */
const SIGNS: readonly {
  readonly kind: ExtraKind;
  readonly needs: readonly (readonly Name[])[];
  readonly never?: readonly Name[];
}[] = [
  { kind: 'meta', needs: [['metaSpend'], ['campaign'], ['impressions']] },
  { kind: 'costs', needs: [['item'], ['unitCost']], never: ['campaign', 'term', 'clicks'] },
  { kind: 'share', needs: [['term'], ['share'], ['campaign'], ['clicks']] },
  { kind: 'purchased', needs: [['purchasedAsin'], ['asin', 'sku'], ['otherOrders', 'orders']] },
  { kind: 'budget', needs: [['inBudget'], ['campaign']], never: ['term'] },
  {
    kind: 'placement',
    needs: [['placement'], ['campaign'], ['clicks'], ['cost']],
    never: ['term'],
  },
  {
    kind: 'products',
    needs: [['asin', 'sku'], ['clicks'], ['cost']],
    never: ['term', 'purchasedAsin'],
  },
  {
    kind: 'conversions',
    needs: [['action'], ['day'], ['conversionsBySale', 'conversions']],
    never: ['term'],
  },
  { kind: 'analytics', needs: [['transaction'], ['purchases', 'revenue']] },
  { kind: 'orders', needs: [['id'], ['day'], ['total', 'subtotal']], never: ['campaign', 'term'] },
  { kind: 'campaigns', needs: [['campaignType'], ['campaign'], ['cost']], never: ['term'] },
];

/** Lines looked at to find the header. */
const SEARCH = 30;
const MAX_ROWS = 400_000;

export interface ReadExtra {
  readonly extra: Extra;
  /** Lines that could not be used, for the person to know about. */
  readonly skipped: number;
}

const find = (keys: readonly string[], name: Name): number => {
  for (const wanted of NAMES[name]) {
    const at = keys.indexOf(headerKey(wanted));
    if (at >= 0) return at;
  }
  return -1;
};

/** Bulk files carry placements, bids and clicks as well. They describe the account and have a reader of their own. */
const BULK: readonly (readonly string[])[] = [
  ['entity', 'operation'],
  ['record type', 'operation'],
  ['type', 'parent id'],
];

function kindOf(keys: readonly string[]): ExtraKind | null {
  if (BULK.some((marks) => marks.every((m) => keys.includes(m)))) return null;
  const has = (name: Name): boolean => find(keys, name) >= 0;
  return (
    SIGNS.find((s) => s.needs.every((any) => any.some(has)) && !s.never?.some(has))?.kind ?? null
  );
}

const unwrap = (text: string): string => (/^="(.*)"$/s.exec(text.trim())?.[1] ?? text).trim();

/** Reads the file if it is one of the known kinds, or returns null so other readers can try. */
export async function readExtra(file: Blob): Promise<ReadExtra | null> {
  const { sheets, open } = await openTable(file);
  for (const sheet of sheets.length > 0 ? sheets : [null]) {
    const found = await readSheet(open(sheet));
    if (found) return found;
  }
  return null;
}

async function readSheet(
  source: AsyncGenerator<readonly { readonly cells: readonly string[] }[]>,
): Promise<ReadExtra | null> {
  const above: string[] = [];
  let keys: string[] | null = null;
  let headers: readonly string[] = [];
  let kind: ExtraKind | null = null;
  const body: (readonly string[])[] = [];
  let looked = 0;
  for await (const batch of source) {
    for (const { cells } of batch) {
      if (keys) {
        if (body.length >= MAX_ROWS) break;
        if (cells.some((c) => c.trim() !== '')) body.push(cells);
        continue;
      }
      const now = cells.map(headerKey);
      kind = kindOf(now);
      if (kind) {
        keys = now;
        headers = cells;
      } else {
        above.push(cells.filter((c) => c.trim() !== '').join(' '));
        if (++looked >= SEARCH) return null;
      }
    }
  }
  if (!keys || !kind) return null;
  const columns = new Map(
    (Object.keys(NAMES) as Name[])
      .map((n) => [n, find(keys, n)] as const)
      .filter(([, i]) => i >= 0),
  );
  return build(kind, columns, headers, body, above);
}

function build(
  kind: ExtraKind,
  columns: ReadonlyMap<Name, number>,
  headers: readonly string[],
  body: readonly (readonly string[])[],
  above: readonly string[],
): ReadExtra {
  const text = (cells: readonly string[], name: Name): string => {
    const at = columns.get(name);
    return at === undefined ? '' : unwrap(cells[at] ?? '');
  };
  const sample = (names: readonly Name[]): string[] =>
    body.slice(0, 400).flatMap((c) => names.map((n) => text(c, n)).filter((v) => v !== ''));
  const dateOrder = inferDateOrder(sample(['day', 'startDay', 'metaDay'])) ?? 'mdy';
  const mark =
    inferDecimalMark(
      sample([
        'cost',
        'sales',
        'total',
        'subtotal',
        'revenue',
        'value',
        'metaSpend',
        'metaValue',
        'unitCost',
        'unitPrice',
      ]),
    ) ?? '.';
  /** Null marks a cell that isn't a number, so the line can be left out and counted. */
  const amount = (cells: readonly string[], name: Name, places: number): number | null =>
    parseScaled(text(cells, name), mark, places);
  const day = (cells: readonly string[], name: Name): Day | null =>
    parseDay(text(cells, name), dateOrder);
  /** "< 10%" and "5%" become shares of one. */
  const share = (cells: readonly string[], name: Name): number | null => {
    const raw = text(cells, name);
    if (isEmptyCell(raw)) return null;
    const n = parseScaled(raw.replace(/[<>%\s]/g, ''), mark, 4);
    if (n === null || n < 0) return null;
    const value = n / 10_000;
    return raw.includes('%') || value > 1 ? value / 100 : value;
  };
  let skipped = 0;
  const each = <T>(read: (cells: readonly string[]) => T | null): T[] => {
    const rows: T[] = [];
    for (const cells of body) {
      if (/^(?:total|gesamt|summe)\b/i.test((cells.find((c) => c.trim() !== '') ?? '').trim()))
        continue;
      const row = read(cells);
      if (row === null) skipped++;
      else rows.push(row);
    }
    return rows;
  };
  const numbers = (cells: readonly string[]): Numbers | null => {
    const clicks = amount(cells, 'clicks', 0);
    const costMicros = amount(cells, 'cost', 6);
    const ordersMilli = amount(cells, 'orders', 3);
    const salesMicros = amount(cells, 'sales', 6);
    return clicks === null || costMicros === null || ordersMilli === null || salesMicros === null
      ? null
      : { clicks, costMicros, ordersMilli, salesMicros };
  };

  const days = body.flatMap((c) =>
    (['day', 'startDay', 'endDay', 'metaDay', 'metaEnd'] as const).flatMap((n) => day(c, n) ?? []),
  );
  const written = [...above, ...sample(['period'])]
    .flatMap((line) => [
      ...line.matchAll(/\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9} \d{1,2}, \d{4}|\b\d{8}\b/g),
    ])
    .flatMap((m) => parseDay(m[0], dateOrder) ?? []);
  const known = days.length > 0 ? days : written;
  const base = {
    from: known.length > 0 ? known.reduce((a, b) => (b < a ? b : a)) : null,
    to: known.length > 0 ? known.reduce((a, b) => (b > a ? b : a)) : null,
    currency:
      sample(['currency'])
        .map((c) => c.toUpperCase())
        .find((c) => /^[A-Z]{3}$/.test(c)) ??
      headers.map(currencyIn).find((c) => c !== null) ??
      sample(['cost', 'total', 'revenue'])
        .map(currencyIn)
        .find((c) => c !== null) ??
      null,
  };
  const done = (extra: Extra): ReadExtra => ({ extra, skipped });

  switch (kind) {
    case 'orders': {
      const seen = new Set<string>();
      // Only used here, to tell a returning buyer from a new one. It isn't kept.
      const buyers = new Map<string, string>();
      const rows = each<ShopOrder | 'again'>((c) => {
        const id = text(c, 'id');
        // Shopify writes one line per product and fills in the order only on the first.
        if (id !== '' && seen.has(id)) return 'again';
        const at = day(c, 'day');
        const total = amount(c, columns.has('total') ? 'total' : 'subtotal', 6);
        const goods = columns.has('subtotal') ? amount(c, 'subtotal', 6) : null;
        const refunded = amount(c, 'refunded', 6);
        if (id === '' || !at || total === null || refunded === null) return null;
        seen.add(id);
        const buyer = text(c, 'email').toLowerCase();
        if (buyer !== '') buyers.set(id, buyer);
        return {
          id,
          day: at,
          totalMicros: total,
          goodsMicros: goods,
          refundedMicros: Math.abs(refunded),
          cancelled:
            text(c, 'cancelled') !== '' || /^(?:voided|cancell?ed)$/i.test(text(c, 'financial')),
          offline: /\bpos\b|draft|point of sale/i.test(text(c, 'source')),
        };
      }).filter((r) => r !== 'again');
      const met = new Set<string>();
      const first = new Map<string, boolean>();
      // Exports run from new to old or the other way round, so the days decide.
      for (const o of rows.toSorted((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) {
        const buyer = buyers.get(o.id);
        if (!buyer || o.cancelled) continue;
        first.set(o.id, !met.has(buyer));
        met.add(buyer);
      }
      return done({
        ...base,
        kind,
        rows: rows.map((o) => ({ ...o, first: first.get(o.id) ?? null })),
      });
    }
    case 'meta': {
      // One line can cover a day or the whole report. Only days can be compared with the shop.
      const daily = body.every(
        (c) => !columns.has('metaEnd') || text(c, 'metaDay') === text(c, 'metaEnd'),
      );
      const plain = headers.some((h) => headerKey(h) === 'day');
      return done({
        ...base,
        kind,
        rows: each<MetaRow>((c) => {
          const costMicros = amount(c, 'metaSpend', 6);
          const clicks = amount(c, 'metaClicks', 0);
          const ordersMilli = amount(c, 'metaPurchases', 3);
          const salesMicros = amount(c, 'metaValue', 6);
          const impressions = amount(c, 'impressions', 0);
          if (
            costMicros === null ||
            clicks === null ||
            ordersMilli === null ||
            salesMicros === null ||
            impressions === null ||
            text(c, 'campaign') === ''
          )
            return null;
          return {
            day: daily || plain ? day(c, 'metaDay') : null,
            campaign: text(c, 'campaign'),
            ad: text(c, 'metaAd'),
            impressions,
            clicks,
            costMicros,
            ordersMilli,
            salesMicros,
          };
        }),
      });
    }
    case 'costs':
      return done({
        ...base,
        kind,
        rows: each<CostRow>((c) => {
          const cost = amount(c, 'unitCost', 6);
          const product = text(c, 'item');
          // An empty cost is unknown. Zero would make the product look like pure profit.
          if (cost === null || product === '' || isEmptyCell(text(c, 'unitCost'))) return null;
          const known = (name: Name): number | null =>
            columns.has(name) && !isEmptyCell(text(c, name)) ? amount(c, name, 6) : null;
          return {
            product,
            costMicros: cost,
            feesMicros: known('unitFees'),
            priceMicros: known('unitPrice'),
          };
        }),
      });
    case 'analytics':
      return done({
        ...base,
        kind,
        rows: each<Purchase>((c) => {
          const count = columns.has('purchases') ? amount(c, 'purchases', 0) : 1;
          const value = amount(c, 'revenue', 6);
          return count === null || value === null
            ? null
            : { id: text(c, 'transaction'), day: day(c, 'day'), count, valueMicros: value };
        }),
      });
    case 'conversions': {
      const bySale = columns.has('conversionsBySale');
      return done({
        ...base,
        kind,
        countedOn: bySale ? 'sale' : 'click',
        rows: each<ConversionDay>((c) => {
          const at = day(c, 'day');
          const milli = amount(c, bySale ? 'conversionsBySale' : 'conversions', 3);
          const value = amount(
            c,
            bySale && columns.has('valueBySale') ? 'valueBySale' : 'value',
            6,
          );
          return !at || milli === null || value === null
            ? null
            : { day: at, action: text(c, 'action'), milli, valueMicros: value };
        }),
      });
    }
    case 'campaigns':
      return done({
        ...base,
        kind,
        rows: each<CampaignCost>((c) => {
          const cost = amount(c, 'cost', 6);
          const orders = amount(c, 'conversions', 3);
          return cost === null || orders === null || text(c, 'campaign') === ''
            ? null
            : {
                campaign: text(c, 'campaign'),
                type: text(c, 'campaignType'),
                costMicros: cost,
                ordersMilli: orders,
              };
        }),
      });
    case 'placement':
      return done({
        ...base,
        kind,
        rows: each<PlacementRow>((c) => {
          const n = numbers(c);
          return n && { campaign: text(c, 'campaign'), placement: text(c, 'placement'), ...n };
        }),
      });
    case 'products':
      return done({
        ...base,
        kind,
        rows: each<ProductRow>((c) => {
          const n = numbers(c);
          const product = text(c, 'asin') || text(c, 'sku');
          return n && product ? { campaign: text(c, 'campaign'), product, ...n } : null;
        }),
      });
    case 'purchased':
      return done({
        ...base,
        kind,
        rows: each<PurchasedRow>((c) => {
          const orders = amount(c, columns.has('otherOrders') ? 'otherOrders' : 'orders', 3);
          const sales = amount(c, columns.has('otherSales') ? 'otherSales' : 'sales', 6);
          const purchased = text(c, 'purchasedAsin');
          return orders === null || sales === null || purchased === ''
            ? null
            : {
                advertised: text(c, 'asin') || text(c, 'sku'),
                purchased,
                ordersMilli: orders,
                salesMicros: sales,
              };
        }),
      });
    case 'share':
      return done({
        ...base,
        kind,
        rows: each<ShareRow>((c) => {
          const n = numbers(c);
          const part = share(c, 'share');
          return n && part !== null
            ? {
                term: text(c, 'term'),
                campaign: text(c, 'campaign'),
                share: part,
                rank: amount(c, 'rank', 0) || null,
                ...n,
              }
            : null;
        }),
      });
    case 'budget':
      return done({
        ...base,
        kind,
        rows: each<BudgetRow>((c) => {
          const n = numbers(c);
          const part = share(c, 'inBudget');
          return n && part !== null
            ? {
                campaign: text(c, 'campaign'),
                inBudget: part,
                missedSalesMicros: columns.has('missedSales') ? amount(c, 'missedSales', 6) : null,
                ...n,
              }
            : null;
        }),
      });
  }
}
