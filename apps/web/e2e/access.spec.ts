import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { openSample } from './helpers.ts';

const PAGES = [
  '',
  '/watch',
  '/jumps',
  '/overlap',
  '/protected',
  '/scorecard',
  '/checks/change',
  '/checks/meta',
  '/checks/shop',
  '/checks/tracking',
  '/checks/pmax',
  '/checks/amazon',
  '/audit',
  '/import',
  '/uploads',
  '/results',
  '/reports',
  '/log',
  '/settings',
];

for (const theme of ['light', 'dark'] as const) {
  test(`no accessibility problems in the ${theme} theme`, async ({ page }) => {
    const id = await openSample(page);
    const check = async (name: string): Promise<void> => {
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
        .analyze();
      expect(
        violations.map(
          (v) =>
            `${name}: ${v.id} (${v.impact}) ${v.nodes
              .slice(0, 3)
              .map((n) => n.target.join(' '))
              .join(' | ')}`,
        ),
      ).toEqual([]);
    };
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    for (const path of PAGES) {
      await page.goto(`http://localhost:5192/app/#/c/${id}${path}`);
      await expect(page.locator('main h1, main .pick').first()).toBeVisible();
      await page.waitForTimeout(250);
      await check(path || 'review');
    }
    await page
      .locator('.clients a')
      .first()
      .or(page.getByRole('link', { name: 'Reports' }))
      .first()
      .click();
    await page.locator('.clients a').first().click();
    await expect(page.locator('.report')).toBeVisible();
    await check('report');
    await page.goto('http://localhost:5192/app/#/');
    await expect(page.locator('.first-up')).toBeVisible();
    await check('clients');
    await page.goto(`http://localhost:5192/app/#/c/${id}`);
    await page.keyboard.press('t');
    await expect(page.locator('.grid-row').first()).toBeVisible();
    await check('table');
    await page.keyboard.press('r');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(300);
    await check('reject');
  });
}

test('everything can be reached with the keyboard alone', async ({ page }) => {
  await openSample(page);
  await page.reload();
  await expect(page.getByRole('row').first()).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
