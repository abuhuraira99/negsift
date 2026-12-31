import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

/**
 * Takes the product pictures for the landing page and the README from the real app.
 * Start the app first: npm run build && npm run preview -w @negsift/web
 */
const APP = process.env.APP ?? 'http://localhost:5182/app/';
const LANDING = 'apps/web/public/shots';
const DOCS = 'docs/images';
for (const folder of [LANDING, DOCS]) mkdirSync(folder, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const tool = await context.newPage();

/** WebP through the browser's own encoder, so no image library is needed. */
async function save(
  path: string,
  target: Page | Locator,
  options: { clip?: { x: number; y: number; width: number; height: number } } = {},
): Promise<void> {
  const png = await ('goto' in target ? target.screenshot(options) : target.screenshot());
  const data = await tool.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext('2d')?.drawImage(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.88 });
    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.readAsDataURL(blob);
    });
  }, png.toString('base64'));
  writeFileSync(path, Buffer.from(data, 'base64'));
  console.log(path, `${Math.round(data.length * 0.00075)} KB`);
}
const settle = (ms = 500): Promise<void> => page.waitForTimeout(ms);
const both = async (name: string): Promise<void> => {
  await save(`${LANDING}/${name}.webp`, page);
  await save(`${DOCS}/${name}.webp`, page);
};

await page.goto(APP);
await page.locator('.clients tbody a', { hasText: 'Harborline' }).waitFor({ timeout: 90_000 });
// Pictures are taken once the database has taken over, so the label reads the same everywhere.
await page.waitForFunction(() => localStorage.getItem('negsift-session'), null, {
  timeout: 90_000,
});
await settle(1500);
await save(`${DOCS}/clients.webp`, page);
const link = async (client: string): Promise<string> =>
  `${APP}${await page.locator('.clients tbody a', { hasText: client }).getAttribute('href')}`;
const harborline = await link('Harborline');
const kettle = await link('Kettle');

await page.goto(harborline);
await page.locator('.pick').first().waitFor();
// Some approvals for the building, taken from further down so the clearest example stays at the top.
await page.getByRole('button', { name: /^Block \d/ }).click();
for (let i = 0; i < 4; i++) {
  await page.locator('.pick').nth(3).click();
  await page.keyboard.press('a');
  await settle(150);
}
await page.getByRole('button', { name: /^All/ }).click();
await page.locator('.pick', { hasText: 'Block, ' }).first().click();
await settle(9500);
await both('review');
await page.keyboard.press('t');
await page.getByRole('row').nth(4).click();
await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
await settle();
await save(`${DOCS}/table.webp`, page);
await page.keyboard.press('t');

for (const [name, url, ready] of [
  ['tracking', `${kettle}/checks/tracking`, '.lines svg'],
  ['pmax', `${kettle}/checks/pmax`, '.split-bar'],
  ['shop', `${kettle}/checks/shop`, '.stacked'],
  ['scorecard', `${kettle}/scorecard`, '.steps-list'],
  ['change', `${kettle}/checks/change`, '.causes'],
  ['meta', `${kettle}/checks/meta`, '.found'],
  ['amazon', `${harborline}/checks/amazon`, '.found'],
  ['results', `${harborline}/results`, '.result'],
  ['audit', `${kettle}/audit`, '.report'],
] as const) {
  await page.goto(url);
  await page.locator(ready).first().waitFor();
  await settle();
  await both(name);
}
const pdf = async (name: string): Promise<void> => {
  await page.emulateMedia({ media: 'print' });
  await page.pdf({
    path: `${DOCS}/${name}.pdf`,
    format: 'A4',
    printBackground: true,
    preferCSSPageSize: true,
  });
  await page.emulateMedia({ media: 'screen' });
};
await pdf('audit');

await page.goto(`${harborline}/uploads`);
await page.getByRole('button', { name: 'Make the file' }).first().waitFor();
await settle();
await save(`${DOCS}/uploads.webp`, page);
await page.goto(`${harborline}/import`);
await page.getByRole('button', { name: /Amazon US, week after/ }).click();
await page.getByRole('button', { name: 'Import', exact: true }).waitFor();
await settle();
await page.evaluate(() =>
  window.scrollTo(
    0,
    (document.querySelector('.file')?.getBoundingClientRect().top ?? 0) + scrollY - 90,
  ),
);
await settle(200);
await save(`${DOCS}/import.webp`, page);
await page.goto(`${harborline}/reports`);
await page.locator('.clients a').first().click();
await page.locator('.report').waitFor();
await settle();
await save(`${DOCS}/report.webp`, page);
await pdf('client-report');
await page.goto(`${harborline}/jumps`);
await page.locator('.weeks').first().waitFor();
await settle();
await save(`${DOCS}/jumps.webp`, page);
await page.goto(`${harborline}/log`);
await page.locator('.log li').first().waitFor();
await settle();
await save(`${DOCS}/log.webp`, page);

await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
await page.goto(harborline);
await page.locator('.pick', { hasText: 'Block, ' }).first().click();
await settle();
await save(`${DOCS}/review-dark.webp`, page);
await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
// The suggestion opened above stays open, as it would on a phone.
await page.setViewportSize({ width: 390, height: 844 });
await settle();
await save(`${DOCS}/review-phone.webp`, page);

// The public pages, and the picture other sites show when someone shares a link.
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(new URL('../', APP).href);
await settle(1200);
await save(`${DOCS}/front.webp`, page);
await page.locator('#run').scrollIntoViewIfNeeded();
await page.locator('.run__list').waitFor();
await page.evaluate(() => document.getElementById('run')?.scrollIntoView());
await settle(900);
await save(`${DOCS}/run.webp`, page);
await page.goto(new URL('../work/', APP).href);
await settle(900);
await save(`${DOCS}/work.webp`, page);
await page.setViewportSize({ width: 1200, height: 630 });
await page.goto(new URL('../', APP).href);
await settle(1200);
await page.screenshot({ path: 'apps/web/public/share.jpg', type: 'jpeg', quality: 88 });
await browser.close();
