import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  ImportError,
  inspect,
  missingFields,
  readAll,
  readReport,
  writeCsv,
  writeXlsx,
} from '../src/index.ts';
import type { FormatSpec } from '../src/index.ts';
import { blobOf, importAll } from './helpers.ts';

const csv = (rows: string[][]): string => writeCsv(rows);

const SP = [
  'Start Date',
  'End Date',
  'Portfolio name',
  'Currency',
  'Campaign Name',
  'Ad Group Name',
  'Targeting',
  'Match Type',
  'Customer Search Term',
  'Impressions',
  'Clicks',
  'Click-Thru Rate (CTR)',
  'Cost Per Click (CPC)',
  'Spend',
  '7 Day Total Sales ',
  'Total Advertising Cost of Sales (ACOS) ',
  'Total Return on Advertising Spend (ROAS)',
  '7 Day Total Orders (#)',
  '7 Day Total Units (#)',
  '7 Day Conversion Rate',
];
const spRow = (over: Record<string, string> = {}): string[] => {
  const base: Record<string, string> = {
    'Start Date': 'Dec 01, 2026',
    'End Date': 'Dec 07, 2026',
    'Portfolio name': 'No Portfolio',
    Currency: 'USD',
    'Campaign Name': 'Beds',
    'Ad Group Name': 'All',
    Targeting: 'dog bed',
    'Match Type': 'BROAD',
    'Customer Search Term': 'big dog bed',
    Impressions: '1,204',
    Clicks: '12',
    Spend: '$14.40',
    '7 Day Total Sales ': '$92.00',
    '7 Day Total Orders (#)': '2',
  };
  return SP.map((h) => over[h] ?? base[h] ?? '');
};

describe('Google reports in German', () => {
  it('are recognised, with their match types and total line', async () => {
    const text = [
      'Bericht zu Suchbegriffen',
      '1. Dezember 2026 - 7. Dezember 2026',
      'Suchbegriff,Keyword-Option,Kampagne,Anzeigengruppe,Keyword,Tag,Währungscode,Kosten,Impr.,Klicks,Conversions,Conv.-Wert',
      'hundebett waschbar,Genau passend,Betten,Hund,hundebett,2026-12-02,EUR,"12,50",300,10,"1,00","49,90"',
      'Gesamt: Suchbegriffe,,,,,,EUR,"12,50",300,10,"1,00","49,90"',
    ].join('\n');
    const file = new Blob([text]);
    const found = await inspect(file, 'bericht.csv');
    expect(found.candidates[0]?.format.id).toBe('google-search-terms');
    expect(found.currency).toBe('EUR');
    expect(missingFields(found.mapping)).toEqual([]);
    const reader = readReport(file, {
      format: found.candidates[0]?.format as FormatSpec,
      mapping: found.mapping,
      headerRow: found.headerRow,
      sheet: found.sheet,
      currency: 'EUR',
      account: 'DE',
      decimalMark: found.decimalMark ?? ',',
      dateOrder: found.dateOrder ?? 'dmy',
      range: found.range,
    });
    const facts = [];
    for await (const batch of reader) facts.push(...batch.facts);
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({
      costMicros: 12_500_000,
      salesMicros: 49_900_000,
      matchType: 'exact',
    });
  });
});

describe('Amazon', () => {
  it('reads the old Sponsored Products report', async () => {
    const { found, facts, summary } = await importAll(
      csv([
        SP,
        spRow(),
        spRow({
          Targeting: 'close-match',
          'Match Type': '-',
          'Customer Search Term': 'b00ipgvvz4',
        }),
      ]),
    );
    expect(found.candidates[0]?.format.id).toBe('amazon-sp-legacy');
    expect(found.currency).toBe('USD');
    expect(facts[0]).toEqual({
      platform: 'amazon',
      account: 'Test',
      currency: 'USD',
      adProduct: 'Sponsored Products',
      day: '2026-12-01',
      days: 7,
      campaign: 'Beds',
      adGroup: 'All',
      target: 'dog bed',
      matchType: 'broad',
      term: 'big dog bed',
      impressions: 1204,
      clicks: 12,
      costMicros: 14_400_000,
      ordersMilli: 2000,
      salesMicros: 92_000_000,
    });
    expect(facts[1]?.matchType).toBe('auto');
    expect(summary).toMatchObject({
      grain: 'period',
      accepted: 2,
      rejected: 0,
      from: '2026-12-01',
      to: '2026-12-07',
    });
  });

  it('gives every summary line the period of the whole report', async () => {
    const { facts } = await importAll(
      csv([SP, spRow({ 'Start Date': 'Dec 03, 2026', 'End Date': 'Dec 03, 2026' }), spRow()]),
    );
    expect(facts.map((f) => [f.day, f.days])).toEqual([
      ['2026-12-01', 7],
      ['2026-12-01', 7],
    ]);
  });

  it('reads the vendor version with 14-day columns', async () => {
    const header = SP.map((h) => h.replace('7 Day', '14 Day')).concat(
      '14 Day Brand Halo ASIN Units (#)',
    );
    const { found, facts } = await importAll(csv([header, [...spRow(), '0']]));
    expect(found.candidates[0]?.format.id).toBe('amazon-sp-vendor-legacy');
    expect(facts[0]?.ordersMilli).toBe(2000);
  });

  it('reads the rupee header variant and money written as Rs.', async () => {
    const header = SP.map((h) => (h === '7 Day Total Sales ' ? '7 Day Total Sales (₹)' : h));
    const row = spRow({ Currency: 'INR', Spend: 'Rs.8707.78' });
    row[SP.indexOf('7 Day Total Sales ')] = 'Rs.1,08,000.00';
    const { facts } = await importAll(csv([header, row]));
    expect(facts[0]).toMatchObject({
      costMicros: 8_707_780_000,
      salesMicros: 108_000_000_000,
      currency: 'INR',
    });
  });

  it('uses click orders from the old Sponsored Brands report, not orders after a view', async () => {
    const header = [
      'Date',
      'Currency',
      'Campaign Name',
      'Ad Group Name',
      'Targeting',
      'Match Type',
      'Customer Search Term',
      'Cost type',
      'Impressions',
      'Viewable Impressions',
      'Clicks',
      'Spend',
      '14 Day Total Sales',
      '14 Day Total Orders (#)',
      '14 Day Total Sales – (Click)',
      '14 Day Total Orders (#) – (Click)',
    ];
    const { found, facts } = await importAll(
      csv([
        header,
        [
          'Dec 02, 2026',
          'USD',
          'SB',
          'G',
          'bed',
          'EXACT',
          'bed',
          'CPC',
          '90',
          '80',
          '9',
          '9.10',
          '100',
          '3',
          '60',
          '2',
        ],
      ]),
    );
    expect(found.candidates[0]?.format).toMatchObject({
      id: 'amazon-sb-legacy',
      confirmed: 'not confirmed',
    });
    expect(facts[0]).toMatchObject({
      adProduct: 'Sponsored Brands',
      ordersMilli: 2000,
      salesMicros: 60_000_000,
      days: 1,
    });
  });

  it('reads the new unified export with wrapped IDs and one range per line', async () => {
    const header = [
      'Budget currency',
      'Date range',
      'Advertiser account ID',
      'Campaign ID',
      'Campaign name',
      'Ad group ID',
      'Ad group name',
      'Search term',
      'Impressions',
      'Clicks',
      'CTR',
      'Total cost',
      'Purchases',
      'Sales',
      'Purchase rate',
    ];
    const { found, facts } = await importAll(
      `\ufeff${csv([header, ['GBP', 'Dec 02, 2026 - Dec 05, 2026', '="1"', '="97105648594138"', 'Beds', '="2"', 'All', 'big dog bed', '300', '4', '1.3333%', '1.42', '1', '20.00', '0.3333%'], ['GBP', 'Dec 01, 2026 - Dec 07, 2026', '="1"', '="97105648594138"', 'Beds', '="2"', 'All', '*', '10', '1', '10.0000%', '0.40', '0', '', '']])}`,
    );
    expect(found.candidates[0]?.format.id).toBe('amazon-unified');
    expect(found.advice).toHaveLength(3);
    expect(facts[0]).toMatchObject({
      currency: 'GBP',
      day: '2026-12-01',
      days: 7,
      ordersMilli: 1000,
      matchType: 'unknown',
    });
  });

  it('finds the search term sheet inside a bulk file and takes the period from its name', async () => {
    const header = [
      'Product',
      'Campaign ID',
      'Ad group ID',
      'Keyword ID',
      'Product Targeting ID',
      'Campaign name (Informational only)',
      'Ad group name (Informational only)',
      'State',
      'Campaign state (Informational only)',
      'Bid',
      'Keyword text',
      'Match type',
      'Product targeting expression',
      'Customer search term',
      'Impressions',
      'Clicks',
      'Spend',
      'Sales',
      'Orders',
    ];
    const n = (number: string): { number: string } => ({ number });
    const bytes = writeXlsx([
      {
        name: 'Portfolios',
        rows: [
          ['Portfolio ID', 'Portfolio name'],
          ['1', 'x'],
        ],
      },
      {
        name: 'SP Search Term Report',
        rows: [
          header,
          [
            'Sponsored Products',
            '11',
            '22',
            '',
            '33',
            'Beds',
            'All',
            'enabled',
            'enabled',
            n('0.75'),
            '',
            '',
            'loose-match',
            'cheap bed',
            n('50'),
            n('3'),
            n('2.1'),
            n('0'),
            n('0'),
          ],
        ],
      },
    ]);
    const { found, facts } = await importAll(bytes, 'bulk-a1b2-20261201-20261207-1765.xlsx');
    expect(found).toMatchObject({
      sheet: 'SP Search Term Report',
      range: { from: '2026-12-01', to: '2026-12-07' },
    });
    expect(facts[0]).toMatchObject({
      target: 'loose-match',
      matchType: 'auto',
      costMicros: 2_100_000,
      days: 7,
    });
  });
});

describe('Google', () => {
  const text = csv([
    ['Search terms report'],
    ['December 1, 2026 - December 7, 2026'],
    [
      'Search term',
      'Match type',
      'Added/Excluded',
      'Keyword',
      'Campaign',
      'Ad group',
      'Impr.',
      'Clicks',
      'CTR',
      'Currency code',
      'Cost',
      'Conversions',
      'Conv. value',
    ],
    [
      'green tea',
      'Phrase match (close variant)',
      'None',
      '"tea"',
      'Tea',
      'Green',
      '2,200',
      '310',
      '14.09%',
      'USD',
      '1,465.00',
      '2.50',
      '91.00',
    ],
    [
      'tea near me',
      'AI Max',
      'None',
      ' --',
      'Tea',
      'Green',
      '20',
      '1',
      '5.00%',
      'USD',
      '1.00',
      '0.00',
      ' --',
    ],
    [
      'Total: Search terms',
      '',
      '',
      '',
      '',
      '',
      '2,220',
      '311',
      '',
      'USD',
      '1,466.00',
      '2.50',
      '91.00',
    ],
    [
      'Total: Account',
      '',
      '',
      '',
      '',
      '',
      '9,220',
      '911',
      '',
      'USD',
      '9,999.00',
      '22.50',
      '991.00',
    ],
  ]);

  it('reads the report with its title, date range and totals', async () => {
    const { found, facts, summary } = await importAll(text);
    expect(found).toMatchObject({
      headerRow: 3,
      range: { from: '2026-12-01', to: '2026-12-07' },
      currency: 'USD',
    });
    expect(facts[0]).toMatchObject({
      target: 'tea',
      matchType: 'phrase',
      ordersMilli: 2500,
      impressions: 2200,
      days: 7,
    });
    expect(facts[1]).toMatchObject({
      target: '',
      matchType: 'auto',
      ordersMilli: 0,
      salesMicros: 0,
    });
    expect(summary).toMatchObject({
      summaryRows: 2,
      statedCostMicros: 1_466_000_000,
      warnings: [],
    });
  });

  it('reads the UTF-16 file Google calls Excel .csv', async () => {
    const tabbed = writeCsv(
      text
        .trim()
        .split('\r\n')
        .map(
          (l) =>
            l
              .match(/("([^"]|"")*"|[^,]*)(,|$)/g)
              ?.map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replaceAll('""', '"')) ?? [],
        ),
      { delimiter: '\t', bom: true },
    );
    const { facts } = await importAll(new Uint8Array(Buffer.from(tabbed, 'utf16le')));
    expect(facts).toHaveLength(2);
    expect(facts[0]?.costMicros).toBe(1_465_000_000);
  });

  it('warns when the value column counts more conversions than the orders column', async () => {
    const found = await inspect(blobOf(text.replace('Conv. value', 'All conv. value')), 'x.csv');
    expect(found.caution).toMatch(/all conversions/);
  });

  it('says so when Google hides searches from the lines', async () => {
    const { summary } = await importAll(text.replace('"1,466.00"', '"1,900.00"'));
    expect(summary.warnings.join()).toMatch(/hidden|incomplete/);
  });
});

describe('Microsoft', () => {
  const api = (orders: string): string =>
    csv([
      ['Report Name: Search Query'],
      ['Report Time: 12/1/2026,12/7/2026'],
      ['Potential Incomplete Data: true'],
      ['Rows: 1'],
      [''],
      [
        'TimePeriod',
        'CampaignName',
        'CampaignId',
        'AdGroupName',
        'SearchQuery',
        'Keyword',
        'BidMatchType',
        'DeliveredMatchType',
        'Impressions',
        'Clicks',
        'Spend',
        orders,
        'Revenue',
      ],
      [
        '2026-12-01',
        'Drills',
        '[180001]',
        'Bits',
        'hss drill bits',
        'drill bits',
        'Broad',
        'Phrase',
        '100',
        '10',
        '4.40',
        '1.5',
        '1,050.00',
      ],
      [''],
      ['@2026 Microsoft Corporation. All rights reserved. '],
    ]);

  it('reads the API layout and prefers the conversions column that works', async () => {
    const { found, facts, summary } = await importAll(api('ConversionsQualified'));
    expect(found.candidates[0]?.format.id).toBe('microsoft-api');
    expect(found.caution).toBeNull();
    expect(facts[0]).toMatchObject({
      matchType: 'broad',
      ordersMilli: 1500,
      salesMicros: 1_050_000_000,
      day: '2026-12-01',
      days: 1,
    });
    expect(summary).toMatchObject({ accepted: 1, rejected: 0, summaryRows: 1 });
  });

  it('warns about the conversions column that is always zero', async () => {
    expect((await inspect(blobOf(api('Conversions')), 'x.csv')).caution).toMatch(/always 0/);
  });

  it('opens the CSV inside the zip Microsoft sends', async () => {
    const zip = zipSync({
      'Search terms.csv': new TextEncoder().encode(api('ConversionsQualified')),
    });
    expect((await importAll(zip, 'report.zip')).facts).toHaveLength(1);
    await expect(
      inspect(blobOf(zipSync({ 'a.csv': new Uint8Array(3), 'b.csv': new Uint8Array(3) })), 'x.zip'),
    ).rejects.toThrow(/several reports/);
  });
});

describe('Walmart', () => {
  it('adds the two sales columns of the item keyword report', async () => {
    const { found, facts } = await importAll(
      csv([
        [
          'date',
          'campaignName',
          'adGroupName',
          'itemId',
          'biddedKeyword',
          'searchedKeyword',
          'matchType',
          'numAdsShown',
          'numAdsClicks',
          'adSpend',
          'attributedOrders14days',
          'advertisedSkuSales14days',
          'otherSkuSales14days',
        ],
        [
          '2026-12-01',
          'Beds',
          'All',
          '555',
          'dog bed',
          'dog beds large',
          'broad',
          '100',
          '5',
          '3.10',
          '2',
          '40.00',
          '15.50',
        ],
      ]),
    );
    expect(found.candidates[0]?.format.id).toBe('walmart-item-keyword');
    expect(found.caution).toMatch(/twice/);
    expect(facts[0]?.salesMicros).toBe(55_500_000);
  });
});

describe('messy files', () => {
  const header = [
    'Search term',
    'Campaign',
    'Ad group',
    'Clicks',
    'Cost',
    'Conversions',
    'Conv. value',
    'Impr.',
    'Day',
  ];
  const good = ['tea', 'Tea', 'Green', '3', '1.50', '1', '20.00', '40', '2026-12-01'];

  it('says exactly which lines were rejected and why', async () => {
    const bad = (i: number, v: string): string[] => good.map((c, j) => (j === i ? v : c));
    const { rejects, summary } = await importAll(
      csv([
        header,
        good,
        bad(0, ''),
        bad(4, 'abc'),
        bad(8, 'soon'),
        bad(3, '-2'),
        bad(1, ''),
        bad(7, '1'),
        ['tea', 'Tea'],
      ]),
    );
    expect(rejects.map((r) => [r.row, r.reason])).toEqual([
      [3, 'There is no search term.'],
      [4, 'Cost is not a number: "abc".'],
      [5, 'The date can\'t be read: "soon".'],
      [6, 'Clicks is below zero: "-2".'],
      [7, 'There is no campaign name.'],
      [8, 'There are more clicks (3) than impressions (1).'],
      [9, 'The line is cut short. The export may not have finished.'],
    ]);
    expect(summary.warnings[0]).toBe('7 of 8 lines could not be read.');
  });

  it('reads European numbers and dates', async () => {
    const { found, facts } = await importAll(
      writeCsv(
        [header, ['tee', 'Tee', 'Grün', '3', '1.234,50', '1,5', '20,00', '1.040', '25.12.2026']],
        { delimiter: ';' },
      ),
    );
    expect(found).toMatchObject({ decimalMark: ',', dateOrder: 'dmy' });
    expect(facts[0]).toMatchObject({
      costMicros: 1_234_500_000,
      ordersMilli: 1500,
      impressions: 1040,
      day: '2026-12-25',
    });
  });

  it('refuses a line in another currency instead of adding it up', async () => {
    const { rejects } = await importAll(
      csv([
        [...header, 'Currency code'],
        [...good, 'USD'],
        [...good, 'CAD'],
      ]),
    );
    expect(rejects[0]?.reason).toBe('This line is in CAD, but the account uses USD.');
  });

  it('asks for the period when a report shows none', async () => {
    const rows = csv([header.slice(0, 8), good.slice(0, 8)]);
    await expect(importAll(rows)).rejects.toThrow(/period it covers/);
    const { facts } = await importAll(rows, 'x.csv', {
      range: { from: '2026-12-01', to: '2026-12-07' },
    });
    expect(facts[0]).toMatchObject({ day: '2026-12-01', days: 7 });
  });

  it.each([
    ['an empty file', '', 'empty'],
    ['a web page', '<!DOCTYPE html><html><body>Sign in</body></html>', 'web_page'],
    ['a picture', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3]), 'not_text'],
    ['an old .xls file', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]), 'old_excel'],
  ] as const)('explains what is wrong with %s', async (_, data, code) => {
    await expect(inspect(blobOf(data), 'x')).rejects.toMatchObject({ code });
  });

  it('reports a file with columns but no lines, and a file cut off inside a quote', async () => {
    await expect(importAll(csv([header]))).rejects.toMatchObject({ code: 'no_rows' });
    await expect(importAll(`${csv([header, good])}"tea,Te`)).rejects.toMatchObject({
      code: 'cut_off',
    });
  });

  it('recognises nothing in an unknown table, then reads it with a mapping by hand', async () => {
    const file = blobOf(
      csv([
        ['Zoekterm', 'Campagne', 'Kliks', 'Kosten', 'Orders2', 'Datum'],
        ['thee', 'Thee', '3', '1.50', '1', '2026-12-01'],
      ]),
    );
    const found = await inspect(file, 'x.csv');
    expect(found.candidates).toEqual([]);
    const known = await inspect(file, 'x.csv', {
      formatId: 'google-search-terms',
      mappings: new Map([
        [found.signature, { term: 0, campaign: 1, clicks: 2, cost: 3, orders: 4, day: 5 }],
      ]),
    });
    expect(known.missing).toEqual([]);
    const format = (await inspect(blobOf(csv([header, good])), 'x.csv')).candidates[0]?.format;
    if (!format) throw new Error('no format');
    const { facts } = await readAll(file, {
      format,
      mapping: known.mapping,
      headerRow: 1,
      currency: 'EUR',
      account: 'a',
      decimalMark: '.',
      dateOrder: 'ymd',
    });
    expect(facts[0]).toMatchObject({ term: 'thee', currency: 'EUR' });
  });

  it('names the columns still missing', async () => {
    const file = blobOf(
      csv([
        ['Search term', 'Campaign', 'Clicks', 'Avg. CPC', 'Added/Excluded'],
        ['a', 'b', '1', '1', ''],
      ]),
    );
    const found = await inspect(file, 'x.csv');
    const format = found.candidates[0]?.format;
    if (!format) throw new Error('no format');
    expect(found.missing).toEqual(['cost', 'orders']);
    await expect(
      readAll(file, {
        format,
        mapping: found.mapping,
        headerRow: 1,
        currency: 'USD',
        account: 'a',
        decimalMark: '.',
        dateOrder: 'ymd',
      }),
    ).rejects.toThrow(ImportError);
  });
});
