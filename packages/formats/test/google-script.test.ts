import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { readExtra, writeCsv } from '../src/index.ts';
import { importAll } from './helpers.ts';

/** Runs the script against stand-ins for Google's own objects, then feeds what it wrote to the readers. */
const SCRIPT = readFileSync(
  resolve(import.meta.dirname, '../../../apps/web/public/files/google-ads-weekly-export.js'),
  'utf8',
);

it('writes tabs that Negsift reads without help', async () => {
  const metrics = {
    impressions: '900',
    clicks: '12',
    costMicros: '8400000',
    conversions: 1.5,
    conversionsValue: 60,
    conversionsByConversionDate: 2,
    conversionsValueByConversionDate: 80,
  };
  const segments = { date: '2026-12-01' };
  const rows: Record<string, unknown> = {
    ' search_term_view': {
      metrics,
      segments: {
        ...segments,
        searchTermMatchType: 'NEAR_PHRASE',
        keyword: { info: { text: 'green tea' } },
      },
      searchTermView: { searchTerm: 'green tea sale', status: 'NONE' },
      campaign: { name: 'Tea' },
      adGroup: { name: 'Green' },
    },
    campaign_search_term_view: {
      metrics,
      segments,
      campaignSearchTermView: { searchTerm: 'tea length dress' },
      campaign: { name: 'PMax tea' },
    },
    ' campaign ': {
      metrics,
      segments,
      campaign: { name: 'PMax tea', advertisingChannelType: 'PERFORMANCE_MAX' },
    },
    ' customer ': { metrics, segments: { ...segments, conversionActionName: 'Purchase' } },
  };
  const queries: string[] = [];
  const tabs = new Map<string, unknown[][]>();
  const sheet = (name: string) => ({
    clearContents: () => tabs.delete(name),
    getRange: () => ({
      setNumberFormat: () => {},
      setValues: (values: unknown[][]) => tabs.set(name, values),
    }),
  });
  const context = {
    Logger: { log: () => {} },
    Utilities: { formatDate: (d: Date) => d.toISOString().slice(0, 10) },
    SpreadsheetApp: {
      openByUrl: () => ({ getSheetByName: () => null, insertSheet: (name: string) => sheet(name) }),
    },
    AdsApp: {
      currentAccount: () => ({ getCurrencyCode: () => 'USD', getTimeZone: () => 'UTC' }),
      search: (query: string) => {
        queries.push(query);
        const from = query.slice(query.indexOf(' FROM ') + 5);
        const key = Object.keys(rows).find((k) => from.startsWith(k) || from.trim().startsWith(k));
        let left = key ? 1 : 0;
        return { hasNext: () => left-- > 0, next: () => rows[key ?? ''] };
      },
    },
  };
  runInNewContext(`${SCRIPT}\nmain();`, context);

  expect(queries).toHaveLength(4);
  expect(queries.every((q) => q.startsWith('SELECT '))).toBe(true);
  // Nothing in it can change an account.
  expect(SCRIPT).not.toMatch(
    /\.(?:pause|enable|remove|setBid|createNegative\w*|newKeyword\w*|mutate\w*)\(/,
  );

  const csv = (name: string): string =>
    writeCsv((tabs.get(name) ?? []).map((r) => r.map((c) => String(c))));
  const search = await importAll(csv('Search terms'));
  expect(search.facts).toMatchObject([
    {
      term: 'green tea sale',
      target: 'green tea',
      matchType: 'phrase',
      costMicros: 8_400_000,
      ordersMilli: 1500,
      day: '2026-12-01',
    },
  ]);
  const pmax = await importAll(csv('Performance Max'));
  expect(pmax.facts).toMatchObject([
    { term: 'tea length dress', adProduct: 'Performance Max', matchType: 'auto', adGroup: '' },
  ]);
  expect((await readExtra(new Blob([csv('Campaigns')])))?.extra).toMatchObject({
    kind: 'campaigns',
    rows: [{ campaign: 'PMax tea', type: 'Performance Max', costMicros: 8_400_000 }],
  });
  expect((await readExtra(new Blob([csv('Conversions')])))?.extra).toMatchObject({
    kind: 'conversions',
    countedOn: 'sale',
    rows: [{ action: 'Purchase', milli: 2000 }],
  });
});
