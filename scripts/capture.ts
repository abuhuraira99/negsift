import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

/**
 * Takes the product pictures for the landing page and the README from the real app with sample data.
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
const settle = (): Promise<void> => page.waitForTimeout(450);

await page.goto(APP);
await page.locator('.clients tbody a', { hasText: 'Harborline' }).waitFor({ timeout: 90_000 });
await settle();
await save(`${DOCS}/clients.webp`, page);
await page.locator('.clients tbody a', { hasText: 'Harborline' }).click();
await page.locator('.pick').first().waitFor();
const base = `${APP}#/c/${/#\/c\/([^/]+)/.exec(page.url())?.[1]}`;

// Some approvals for the receipt, taken from further down so the clearest example stays at the top.
await page.getByRole('button', { name: /^Block \d/ }).click();
for (let i = 0; i < 4; i++) {
  await page.locator('.pick').nth(3).click();
  await page.keyboard.press('a');
  await page.waitForTimeout(150);
}
await page.getByRole('button', { name: /^All/ }).click();
await page.locator('.pick', { hasText: 'Block, ' }).first().click();
await page.waitForTimeout(9500);
await save(`${LANDING}/review.webp`, page);
await save(`${DOCS}/review.webp`, page);
await page.keyboard.press('t');
await page.getByRole('row').nth(4).click();
await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
await settle();
await save(`${LANDING}/table.webp`, page, { clip: { x: 0, y: 0, width: 1440, height: 620 } });
await save(`${DOCS}/table.webp`, page);
await page.keyboard.press('t');

const crop = async (name: string, from: Locator, width = 1180): Promise<void> => {
  const box = await from.boundingBox();
  if (!box) throw new Error(`${name} is not on the page`);
  await save(`${LANDING}/${name}.webp`, page, {
    clip: {
      x: Math.round(box.x + box.width / 2 - width / 2),
      y: Math.round(box.y),
      width,
      height: Math.round(width * 0.6),
    },
  });
};

await page.goto(`${base}/uploads`);
await page.getByRole('button', { name: 'Make the file' }).first().waitFor();
await settle();
await save(`${DOCS}/uploads.webp`, page);
await crop('uploads', page.locator('section.fact').first());

await page.goto(`${base}/import`);
await page.getByRole('button', { name: /Amazon US, week after/ }).click();
await page.getByRole('button', { name: 'Import', exact: true }).waitFor();
await settle();
const card = page.locator('.file').first();
await page.evaluate(() =>
  window.scrollTo(
    0,
    (document.querySelector('.file')?.getBoundingClientRect().top ?? 0) + scrollY - 90,
  ),
);
await crop('import', card);
await save(`${DOCS}/import.webp`, page);

await page.goto(`${base}/results`);
await page.locator('.result').first().waitFor();
await settle();
await save(`${DOCS}/results.webp`, page);
await crop('results', page.locator('.first-up'));

await page.goto(`${base}/reports`);
await page.locator('.clients a').first().click();
await page.locator('.report').waitFor();
await settle();
await save(`${DOCS}/report.webp`, page);
// The header stays on screen, so the report has to sit below it.
await page.evaluate(() =>
  window.scrollTo(
    0,
    (document.querySelector('.report')?.getBoundingClientRect().top ?? 0) + scrollY - 64,
  ),
);
await crop('report', page.locator('.report'), 780);
await page.emulateMedia({ media: 'print' });
await page.pdf({
  path: `${DOCS}/sample-report.pdf`,
  format: 'A4',
  printBackground: true,
  preferCSSPageSize: true,
});
await page.emulateMedia({ media: 'screen' });

await page.goto(`${base}/jumps`);
await page.locator('.weeks').first().waitFor();
await settle();
await save(`${DOCS}/jumps.webp`, page);
await page.goto(`${base}/log`);
await page.locator('.log li').first().waitFor();
await settle();
await save(`${DOCS}/log.webp`, page);

await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
await page.goto(base);
await page.locator('.pick').first().waitFor();
await settle();
await save(`${DOCS}/review-dark.webp`, page);
await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
await page.setViewportSize({ width: 390, height: 844 });
await page.locator('.pick', { hasText: 'Block, ' }).first().click();
await settle();
await save(`${DOCS}/review-phone.webp`, page);
await save(`${LANDING}/review-phone.webp`, page, {
  clip: { x: 0, y: 96, width: 390, height: 560 },
});

// The picture other sites show when someone shares a link.
await page.setViewportSize({ width: 1200, height: 630 });
await page.goto(new URL('../', APP).href);
await settle();
await page.waitForTimeout(800);
await page.screenshot({ path: 'apps/web/public/share.jpg', type: 'jpeg', quality: 86 });
await browser.close();
