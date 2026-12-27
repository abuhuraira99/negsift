import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { Random } from '@negsift/sample';
import { writeCsv } from '@negsift/formats';

/**
 * Imports a very large file in a real page and measures how long it takes and how long the page ever stops
 * answering. Writes docs/measured/browser.json, which npm run speed puts in the report.
 * Start the app first: npm run build && npm run preview -w @negsift/web
 */
const APP = process.env.APP ?? 'http://localhost:5182/app/';
const ROWS = Number(process.argv[2] ?? 500_000);

const rng = new Random('browser');
const rows = Array.from({ length: ROWS }, (_, i) => {
  const popular = Math.floor(rng.next() ** 3 * 120_000);
  const clicks = 1 + rng.poisson(2);
  const orders = rng.poisson(clicks * 0.08);
  return [
    `2026-12-${String(1 + (i % 28)).padStart(2, '0')}`,
    `search number ${popular}`,
    'Broad match',
    'None',
    `keyword ${popular % 900}`,
    `Campaign ${popular % 60}`,
    `Group ${popular % 300}`,
    String(clicks * 40),
    String(clicks),
    'USD',
    (clicks * 0.8).toFixed(2),
    orders.toFixed(2),
    (orders * 32).toFixed(2),
  ];
});
const header = [
  'Day',
  'Search term',
  'Match type',
  'Added/Excluded',
  'Keyword',
  'Campaign',
  'Ad group',
  'Impr.',
  'Clicks',
  'Currency code',
  'Cost',
  'Conversions',
  'Conv. value',
];
const path = join(tmpdir(), 'negsift-large.csv');
writeFileSync(path, writeCsv([header, ...rows]));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const opened = performance.now();
await page.goto(APP);
await page.locator('.clients').waitFor({ timeout: 120_000 });
const sample = performance.now() - opened;
const again = performance.now();
await page.reload();
await page.locator('.clients').waitFor({ timeout: 60_000 });
const reload = performance.now() - again;

await page.locator('.clients tbody a', { hasText: 'Quillhaven' }).click();
await page.locator('.pick').first().waitFor();
const decisions: number[] = [];
for (let i = 0; i < 20; i++) {
  decisions.push(
    await page.evaluate(async () => {
      const before = document.querySelector('.decide h1')?.textContent;
      const t = performance.now();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      while (document.querySelector('.decide h1')?.textContent === before)
        await new Promise((r) => requestAnimationFrame(r));
      return performance.now() - t;
    }),
  );
}
await page.goto(page.url().replace(/#.*/, '#/'));
await page.getByRole('button', { name: 'Add a client' }).click();
await page.getByRole('dialog').getByLabel('Name').fill('Large file');
await page.getByRole('dialog').getByRole('button', { name: 'Add client' }).click();
await page.getByRole('heading', { name: 'Settings for Large file' }).waitFor();
await page
  .getByRole('navigation', { name: 'Client pages' })
  .getByRole('link', { name: 'Import' })
  .click();
await page.locator('input[type=file]').setInputFiles(path);
await page.getByRole('button', { name: 'Import', exact: true }).waitFor({ timeout: 60_000 });
await page.evaluate(() => {
  const state = { worst: 0, last: performance.now() };
  Object.assign(window, { state });
  const tick = (): void => {
    const now = performance.now();
    state.worst = Math.max(state.worst, now - state.last);
    state.last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
const start = performance.now();
await page.getByRole('button', { name: 'Import', exact: true }).click();
await page.getByText('Weighing the evidence').waitFor({ timeout: 900_000 });
const stored = performance.now() - start;
await page.getByText(/lines imported/).waitFor({ timeout: 900_000 });
const total = performance.now() - start;
const worst = await page.evaluate(
  () => (window as unknown as { state: { worst: number } }).state.worst,
);
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const count = ROWS.toLocaleString('en-US');
const result = [
  { name: 'Open the sample for the first time, from this computer', value: seconds(sample) },
  { name: 'Open it again', value: seconds(reload) },
  {
    name: 'A decision shows on screen, slowest of 20',
    value: `${Math.round(Math.max(...decisions))} ms`,
  },
  { name: `Read and store ${count} lines`, value: seconds(stored) },
  { name: 'Judge them and update the queue', value: seconds(total - stored) },
  {
    name: 'Longest moment the page did not respond during the import',
    value: `${Math.round(worst)} ms`,
  },
];
console.table(result);
if (ROWS === 500_000) {
  mkdirSync('docs/measured', { recursive: true });
  writeFileSync('docs/measured/browser.json', `${JSON.stringify(result, null, 2)}\n`);
}
await browser.close();
