import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const SITE = 'http://localhost:5192/';

test('the front page runs a report, and takes your own', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => r.method() !== 'GET' && sent.push(r.url()));
  await page.goto(SITE);
  await page.getByRole('button', { name: 'Switch it off' }).click();
  await expect(page.locator('#sign-text')).toContainText('no longer goes there');
  await page.locator('#run').scrollIntoViewIfNeeded();
  await expect(page.locator('.run__say h3')).toContainText("goes to searches that don't pay");
  for (const name of ['Walmart', 'Google', 'Microsoft']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.locator('.run__say p').first()).toContainText(name);
  }
  await page.locator('#own').setInputFiles({
    name: 'mine.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('a,b\n1,2\n'),
  });
  await expect(page.locator('.run__wait')).toBeVisible();
  // Nothing a visitor drops here leaves the browser.
  expect(sent).toEqual([]);
});

test('every link and download on the public pages leads somewhere', async ({ page, request }) => {
  for (const path of ['', 'work/']) {
    await page.goto(SITE + path);
    const links = await page
      .locator('a[href]')
      .evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href));
    for (const link of new Set(links.filter((l) => l.startsWith(SITE)))) {
      const url = new URL(link);
      const response = await request.get(url.origin + url.pathname);
      expect([link, response.status()]).toEqual([link, 200]);
      if (url.hash && url.pathname === new URL(page.url()).pathname)
        await expect(page.locator(url.hash)).toHaveCount(1);
    }
    expect(links.some((l) => l.startsWith('https://wa.me/'))).toBe(true);
    expect(links.some((l) => l.startsWith('mailto:'))).toBe(true);
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`the public pages are accessible in the ${theme}, on a desk and on a phone`, async ({
    page,
  }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 860 });
      for (const path of ['', 'work/']) {
        await page.goto(SITE + path);
        await page.evaluate((t) => localStorage.setItem('negsift-theme', t), theme);
        await page.reload();
        await page.locator('#top').waitFor();
        await page.waitForTimeout(900);
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(
          violations.map((v) => `${path || 'front'} ${width}: ${v.id} ${v.nodes[0]?.target}`),
        ).toEqual([]);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
      }
    }
  });
}
