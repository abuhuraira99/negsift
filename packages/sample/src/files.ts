import { addDays, formatDay, money, toDecimal } from '@negsift/engine';
import type { Action, Fact, MatchType } from '@negsift/engine';
import { writeCsv, writeXlsx } from '@negsift/formats';
import type { CellValue } from '@negsift/formats';
import type { World } from './world.ts';

/** Writes sample data in the layouts the platforms use, so the demo goes through the real importer. */

export interface SampleFile {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const amount = (micros: number, currency: string): string => toDecimal(money(micros, currency));
const grouped = (value: string): string => value.replace(/\B(?=(\d{3})+(?!\d))/, ',');
const longDay = (day: string): string => {
  const [d, m, y] = formatDay(day).split(' ');
  return `${m} ${d}, ${y}`;
};

const RAW_MATCH: Record<string, Partial<Record<MatchType, string>>> = {
  amazon: {
    exact: 'EXACT',
    phrase: 'PHRASE',
    broad: 'BROAD',
    auto: 'TARGETING_EXPRESSION_PREDEFINED',
  },
  google: { exact: 'Exact match', phrase: 'Phrase match', broad: 'Broad match', auto: 'AI Max' },
  microsoft: { exact: 'Exact', phrase: 'Phrase', broad: 'Broad', auto: 'AIOptimized' },
  walmart: { exact: 'exact', phrase: 'phrase', broad: 'broad', auto: '' },
};

/** A search term report for these lines, named and laid out like the platform's own download. */
export function reportFile(world: World, facts: readonly Fact[]): SampleFile {
  const { account, client } = world;
  const cur = account.currency;
  const first = facts.reduce((a, f) => (f.day < a ? f.day : a), facts[0]?.day ?? '2026-12-28');
  const last = facts.reduce((a, f) => {
    const end = addDays(f.day, f.days - 1);
    return end > a ? end : a;
  }, first);
  const daily = account.grain === 1;
  const slug = `${client.slug}-${account.label.toLowerCase().replaceAll(' ', '-')}`;
  const ids = new Map(world.groups.map((g) => [`${g.campaign}|${g.adGroup}`, g]));
  const pmax = (f: Fact): boolean => f.adProduct === 'Performance Max';
  const match = (f: Fact): string => RAW_MATCH[account.platform]?.[f.matchType] ?? '';
  const orders = (f: Fact): string =>
    (f.ordersMilli / 1000).toFixed(account.platform === 'google' ? 2 : 0);

  if (account.platform === 'amazon') {
    const rows = facts.map((f) => {
      const g = ids.get(`${f.campaign}|${f.adGroup}`);
      return [
        cur,
        `${longDay(f.day)} - ${longDay(addDays(f.day, f.days - 1))}`,
        client.name,
        f.adProduct,
        `="${g?.campaignId ?? ''}"`,
        f.campaign,
        `="${g?.adGroupId ?? ''}"`,
        f.adGroup,
        f.target,
        match(f),
        f.term,
        String(f.impressions),
        String(f.clicks),
        amount(f.costMicros, cur),
        orders(f),
        amount(f.salesMicros, cur),
      ];
    });
    const header = [
      'Budget currency',
      'Date range',
      'Advertiser account name',
      'Ad product',
      'Campaign ID',
      'Campaign name',
      'Ad group ID',
      'Ad group name',
      'Targeting',
      'Targeting match type',
      'Search term',
      'Impressions',
      'Clicks',
      'Total cost',
      'Purchases',
      'Sales',
    ];
    return {
      name: `${slug}-search-terms-${last}.csv`,
      type: 'text/csv',
      bytes: text(writeCsv([header, ...rows], { bom: true })),
    };
  }
  if (account.platform === 'google') {
    const header = [
      ...(daily ? ['Day'] : []),
      'Search term',
      'Match type',
      'Added/Excluded',
      'Keyword',
      'Campaign',
      ...(account.pmax ? ['Campaign type'] : []),
      'Ad group',
      'Impr.',
      'Clicks',
      'Currency code',
      'Cost',
      'Conversions',
      'Conv. value',
    ];
    const rows = facts.map((f) => [
      ...(daily ? [f.day] : []),
      f.term,
      pmax(f) ? 'Performance Max' : match(f),
      'None',
      f.target,
      f.campaign,
      ...(account.pmax ? [pmax(f) ? 'Performance Max' : 'Search'] : []),
      f.adGroup,
      grouped(String(f.impressions)),
      grouped(String(f.clicks)),
      cur,
      grouped(amount(f.costMicros, cur)),
      orders(f),
      grouped(amount(f.salesMicros, cur)),
    ]);
    const cost = facts.reduce((n, f) => n + f.costMicros, 0);
    const total = [
      ...(daily ? [''] : []),
      ...(account.pmax ? [''] : []),
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      cur,
      grouped(amount(cost, cur)),
      '',
      '',
    ];
    total[0] = 'Total: Search terms';
    const lines = [
      ['Search terms report'],
      [`${longDay(first)} - ${longDay(last)}`],
      header,
      ...rows,
      total,
    ];
    return {
      name: `${slug}-search-terms-${last}.csv`,
      type: 'text/csv',
      bytes: text(writeCsv(lines)),
    };
  }
  if (account.platform === 'microsoft') {
    const header = [
      'Week',
      'Account',
      'Campaign',
      'Ad group',
      'Keyword',
      'Search term',
      'Bid match type',
      'Delivered match type',
      'Impressions',
      'Clicks',
      'Spend',
      'Currency',
      'Conversions',
      'Revenue',
    ];
    const rows = facts.map((f) => [
      f.day,
      client.name,
      f.campaign,
      f.adGroup,
      f.target,
      f.term,
      match(f),
      match(f),
      String(f.impressions),
      String(f.clicks),
      amount(f.costMicros, cur),
      cur,
      orders(f),
      amount(f.salesMicros, cur),
    ]);
    const lines = [
      ['Report Name: Search term report'],
      [`Report Time: ${first}, ${last}`],
      ['Report Aggregation: Weekly'],
      [`Rows: ${rows.length}`],
      [],
      header,
      ...rows,
      [],
      ['©2026 Microsoft Corporation. All rights reserved.'],
    ];
    return {
      name: `${slug}-search-terms-${last}.csv`,
      type: 'text/csv',
      bytes: text(writeCsv(lines, { bom: true })),
    };
  }
  const header = [
    'Start date',
    'End date',
    'Campaign name',
    'Campaign ID',
    'Ad group name',
    'Ad group ID',
    'Bidded keyword',
    'Match type',
    'Searched keyword',
    'Impressions',
    'Clicks',
    'Ad spend',
    'Orders',
    'Total attributed sales revenue',
  ];
  const rows = facts.map((f) => {
    const g = ids.get(`${f.campaign}|${f.adGroup}`);
    return [
      f.day,
      addDays(f.day, f.days - 1),
      f.campaign,
      g?.campaignId ?? '',
      f.adGroup,
      g?.adGroupId ?? '',
      f.target,
      match(f),
      f.term,
      String(f.impressions),
      String(f.clicks),
      amount(f.costMicros, cur),
      orders(f),
      amount(f.salesMicros, cur),
    ];
  });
  return {
    name: `${slug}-search-terms-${last}.csv`,
    type: 'text/csv',
    bytes: text(writeCsv([header, ...rows])),
  };
}

/** The account's setup in the platform's bulk layout, including anything uploaded since. */
export function setupFile(world: World, uploaded: readonly Action[] = []): SampleFile {
  const { account, client } = world;
  const cur = account.currency;
  const slug = `${client.slug}-${account.label.toLowerCase().replaceAll(' ', '-')}`;
  const group = (campaign: string, adGroup: string): World['groups'][number] | undefined =>
    world.groups.find((g) => g.campaign === campaign && (adGroup === '' || g.adGroup === adGroup));
  let nextId = 700_000_000_001;
  const keywords = world.keywords.map((k) => {
    const change = uploaded.findLast(
      (a) =>
        a.type === 'bid' &&
        a.campaign === k.campaign &&
        a.adGroup === k.adGroup &&
        a.target.toLowerCase() === k.text.toLowerCase() &&
        a.matchType === k.matchType,
    );
    return { ...k, bidMicros: change?.type === 'bid' ? change.toMicros : k.bidMicros };
  });
  const negatives: {
    campaign: string;
    adGroup: string;
    text: string;
    match: 'exact' | 'phrase';
    id: string;
  }[] = [];
  const block = (
    campaign: string,
    adGroup: string,
    value: string,
    match: 'exact' | 'phrase',
  ): void => {
    if (
      !negatives.some(
        (n) =>
          n.campaign === campaign && n.adGroup === adGroup && n.text === value && n.match === match,
      )
    ) {
      negatives.push({ campaign, adGroup, text: value, match, id: String(nextId++) });
    }
  };
  for (const a of uploaded) {
    if (a.type === 'negative')
      for (const p of a.places) block(p.campaign, p.adGroup, a.text, a.match);
    if (a.type !== 'keyword') continue;
    keywords.push({
      id: String(nextId++),
      campaign: a.campaign,
      adGroup: a.adGroup,
      text: a.text,
      matchType: 'exact',
      bidMicros: a.bidMicros,
      costFactor: 1,
      rateFactor: 1,
    });
    if (a.blockSource) for (const s of a.sources) block(s.campaign, s.adGroup, a.text, 'exact');
  }
  const campaigns = [...new Map(world.groups.map((g) => [g.campaign, g])).values()];
  const title = (m: MatchType): string => m[0]?.toUpperCase() + m.slice(1);

  if (account.platform === 'amazon') {
    const header = [
      'Product',
      'Entity',
      'Operation',
      'Campaign ID',
      'Ad group ID',
      'Keyword ID',
      'Product Targeting ID',
      'Campaign name',
      'Ad group name',
      'Campaign name (Informational only)',
      'Ad group name (Informational only)',
      'Targeting type',
      'State',
      'Bid',
      'Keyword text',
      'Match type',
      'Product targeting expression',
    ];
    const product = 'Sponsored Products';
    const rows: (readonly CellValue[])[] = [header];
    for (const c of campaigns) {
      rows.push([
        product,
        'Campaign',
        '',
        c.campaignId,
        '',
        '',
        '',
        c.campaign,
        '',
        c.campaign,
        '',
        c.automatic ? 'Auto' : 'Manual',
        'enabled',
      ]);
    }
    for (const g of world.groups)
      rows.push([
        product,
        'Ad group',
        '',
        g.campaignId,
        g.adGroupId,
        '',
        '',
        '',
        g.adGroup,
        g.campaign,
        g.adGroup,
        '',
        'enabled',
      ]);
    for (const k of keywords) {
      const g = group(k.campaign, k.adGroup);
      const auto = k.matchType === 'auto';
      rows.push([
        product,
        auto ? 'Product targeting' : 'Keyword',
        '',
        g?.campaignId ?? '',
        g?.adGroupId ?? '',
        auto ? '' : k.id,
        auto ? k.id : '',
        '',
        '',
        k.campaign,
        k.adGroup,
        '',
        'enabled',
        { number: amount(k.bidMicros, cur) },
        auto ? '' : k.text,
        auto ? '' : title(k.matchType),
        auto ? k.text : '',
      ]);
    }
    for (const n of negatives) {
      const g = group(n.campaign, n.adGroup);
      rows.push([
        product,
        n.adGroup === '' ? 'Campaign negative keyword' : 'Negative keyword',
        '',
        g?.campaignId ?? '',
        n.adGroup === '' ? '' : (g?.adGroupId ?? ''),
        n.id,
        '',
        '',
        '',
        n.campaign,
        n.adGroup,
        '',
        'enabled',
        '',
        n.text,
        `Negative ${n.match}`,
        '',
      ]);
    }
    return {
      name: `bulk-${slug}.xlsx`,
      type: XLSX,
      bytes: writeXlsx([{ name: 'Sponsored Products Campaigns', rows }]),
    };
  }
  if (account.platform === 'google') {
    const rows = [
      ...keywords
        .filter((k) => k.text !== '')
        .map((k) => [
          k.campaign,
          k.adGroup,
          k.text,
          title(k.matchType),
          amount(k.bidMicros, cur),
          'Enabled',
        ]),
      ...negatives.map((n) => [
        n.campaign,
        n.adGroup,
        n.text,
        `${n.adGroup === '' ? 'Campaign ' : ''}Negative ${title(n.match)}`,
        '',
        'Enabled',
      ]),
    ];
    return {
      name: `${slug}-editor-export.csv`,
      type: 'text/csv',
      bytes: text(
        writeCsv([
          ['Campaign', 'Ad Group', 'Keyword', 'Criterion Type', 'Max CPC', 'Status'],
          ...rows,
        ]),
      ),
    };
  }
  if (account.platform === 'microsoft') {
    const header = [
      'Type',
      'Status',
      'Id',
      'Parent Id',
      'Account ID',
      'Campaign',
      'Ad Group',
      'Client Id',
      'Keyword',
      'Match Type',
      'Bid',
      'Name',
    ];
    const box = (v: string | undefined): string => (v ? `[${v}]` : '');
    const rows = [
      ['Format Version', '', '', '', '', '', '', '', '', '', '', '6.0'],
      ...campaigns.map((c) => [
        'Campaign',
        'Active',
        box(c.campaignId),
        '',
        '[180041]',
        c.campaign,
        '',
        '',
        '',
        '',
        '',
        '',
      ]),
      ...world.groups.map((g) => [
        'Ad Group',
        'Active',
        box(g.adGroupId),
        box(g.campaignId),
        '[180041]',
        g.campaign,
        g.adGroup,
        '',
        '',
        '',
        '',
        '',
      ]),
      ...keywords
        .filter((k) => k.text !== '')
        .map((k) => [
          'Keyword',
          'Active',
          box(k.id),
          box(group(k.campaign, k.adGroup)?.adGroupId),
          '[180041]',
          k.campaign,
          k.adGroup,
          '',
          k.text,
          title(k.matchType),
          amount(k.bidMicros, cur),
          '',
        ]),
      ...negatives.map((n) => [
        n.adGroup === '' ? 'Campaign Negative Keyword' : 'Ad Group Negative Keyword',
        'Active',
        box(n.id),
        box(
          n.adGroup === ''
            ? group(n.campaign, '')?.campaignId
            : group(n.campaign, n.adGroup)?.adGroupId,
        ),
        '[180041]',
        n.campaign,
        n.adGroup,
        '',
        n.text,
        title(n.match),
        '',
        '',
      ]),
    ];
    return {
      name: `${slug}-bulk.csv`,
      type: 'text/csv',
      bytes: text(writeCsv([header, ...rows], { bom: true })),
    };
  }
  const header = [
    'Record Type',
    'Operation',
    'Campaign Id',
    'Ad Group Id',
    'Campaign Name',
    'Ad Group Name',
    'Campaign Targeting Type',
    'Bid',
    'Keyword',
    'Keyword Id',
    'Match Type',
    'Status',
  ];
  const rows: (readonly CellValue[])[] = [
    header,
    ...campaigns.map((c) => [
      'Campaign',
      'update',
      c.campaignId,
      '',
      c.campaign,
      '',
      c.automatic ? 'auto' : 'manual',
      '',
      '',
      '',
      '',
      'Enabled',
    ]),
    ...world.groups.map((g) => [
      'Ad Group',
      'update',
      g.campaignId,
      g.adGroupId,
      g.campaign,
      g.adGroup,
      '',
      '',
      '',
      '',
      '',
      'Enabled',
    ]),
    ...keywords
      .filter((k) => k.text !== '')
      .map((k) => {
        const g = group(k.campaign, k.adGroup);
        return [
          'Keyword',
          'update',
          g?.campaignId ?? '',
          g?.adGroupId ?? '',
          k.campaign,
          k.adGroup,
          '',
          { number: amount(k.bidMicros, cur) },
          k.text,
          k.id,
          title(k.matchType),
          'Enabled',
        ];
      }),
  ];
  return {
    name: `${slug}-bulk-operations.xlsx`,
    type: XLSX,
    bytes: writeXlsx([{ name: 'Bulk operations', rows }]),
  };
}
