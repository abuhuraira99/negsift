import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { addDays } from '../packages/engine/src/index.ts';
import {
  amazonFiles,
  buildWorld,
  CLIENTS,
  reportFile,
  setupFile,
  simulate,
  trackingFiles,
} from '../packages/sample/src/index.ts';

/** Writes the report files that the front page runs and anyone can download. Run it when a layout changes. */
const out = resolve(import.meta.dirname, '../apps/web/public/files');
mkdirSync(out, { recursive: true });
const last = '2026-12-27';
const from = addDays(last, -55);
const world = (slug: string, platform: string) => {
  const client = CLIENTS.find((c) => c.slug === slug);
  const account = client?.accounts.find((a) => a.platform === platform);
  if (!client || !account) throw new Error(`No ${platform} account at ${slug}`);
  return buildWorld(client, { ...account, grain: 7 }, 'window');
};
const put = (name: string, bytes: Uint8Array): void => {
  writeFileSync(`${out}/${name}`, bytes);
  console.log(`${name.padEnd(44)} ${Math.round(bytes.length / 1000)} KB`);
};

for (const [slug, platform, report, setup] of [
  ['harborline-pets', 'amazon', 'amazon-search-term-report.csv', 'amazon-bulk-file.xlsx'],
  ['harborline-pets', 'walmart', 'walmart-keyword-report.csv', 'walmart-bulk-operations.xlsx'],
  ['kettle-and-wren', 'google', 'google-search-terms-report.csv', 'google-ads-editor-export.csv'],
  [
    'tallowgate-candles',
    'microsoft',
    'microsoft-search-term-report.csv',
    'microsoft-bulk-file.csv',
  ],
] as const) {
  const w = world(slug, platform);
  const facts = simulate(w, { from, days: 56, seed: 'window' });
  put(report, reportFile(w, facts).bytes);
  put(setup, setupFile(w).bytes);
  if (platform === 'amazon') {
    const files = amazonFiles(w, facts, last);
    put('amazon-placement-report.csv', files.placement.bytes);
    put('amazon-advertised-product-report.csv', files.products.bytes);
    put('amazon-purchased-product-report.csv', files.purchased.bytes);
    put('amazon-impression-share-report.csv', files.share.bytes);
    put('amazon-budget-report.csv', files.budget.bytes);
    put('product-costs.csv', files.costs.bytes);
  }
  if (platform === 'google') {
    const files = trackingFiles(w, facts, last);
    put('shop-orders.csv', files.orders.bytes);
    put('google-analytics-purchases.csv', files.analytics.bytes);
    put('google-ads-conversions-by-day.csv', files.conversions.bytes);
    put('google-ads-campaign-report.csv', files.campaigns.bytes);
    put('meta-ads-by-day.csv', files.meta.bytes);
  }
}
