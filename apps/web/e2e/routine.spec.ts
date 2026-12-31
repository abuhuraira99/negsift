import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { APP, openSample } from './helpers.ts';

const title = (page: Page): Promise<string> => page.locator('.decide h1').innerText();
const waiting = async (page: Page): Promise<number> =>
  Number(await page.locator('.kinds button').first().locator('span').innerText());

test('the weekly routine, from queue to client report', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const id = await openSample(page);
  const start = await waiting(page);

  // Review by keyboard: approve three, change one's mind, reject one with a reason, put one off.
  const names: string[] = [];
  for (let i = 0; i < 3; i++) {
    names.push(await title(page));
    await page.keyboard.press('a');
    await expect(page.locator('.decide h1')).not.toHaveText(names[i] ?? '');
  }
  await page.keyboard.press('u');
  await expect(page.locator('.receipt h2')).toHaveText('2 changes approved');
  await page.keyboard.press('a');
  await expect(page.locator('.receipt h2')).toHaveText('3 changes approved');
  const refused = await title(page);
  await page.keyboard.press('r');
  await page.keyboard.press('2');
  await expect(page.getByRole('status')).toContainText(`Rejected: ${refused}`);
  await page.keyboard.press('s');
  await page.keyboard.press('1');
  await expect(page.getByRole('status')).toContainText('Put off');
  await expect.poll(() => waiting(page)).toBe(start - 5);

  // Where a number comes from.
  await page.keyboard.press('o');
  await expect(page.getByRole('dialog')).toContainText('add up to');
  await page.keyboard.press('Escape');

  // Bulk approval in the table: everything the client's rule marked as ready.
  await page.keyboard.press('t');
  await page.getByRole('button', { name: /^Ready/ }).click();
  const ready = await waitForCount(page);
  await page.getByRole('checkbox', { name: /^Pick all/ }).check();
  await page
    .getByRole('button', { name: ready > 1 ? `Approve ${ready}` : 'Approve', exact: true })
    .click();
  await expect(page.locator('.receipt h2')).toHaveText(`${3 + ready} changes approved`);

  // Make the files and mark them as uploaded.
  await page.getByRole('link', { name: 'Make upload files' }).click();
  // Each account's section loads by itself, so wait for both. Harborline has changes for Amazon and Walmart.
  const make = page.getByRole('button', { name: 'Make the file' });
  await expect(make).toHaveCount(2);
  for (let made = 1; made <= 2; made++) {
    await make.first().click();
    await expect(page.getByRole('button', { name: 'I uploaded it' })).toHaveCount(made);
  }
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).first().click();
  expect((await download).suggestedFilename()).toMatch(/^harborline-pets-.*\.xlsx$/);
  for (;;) {
    const mark = page.getByRole('button', { name: 'I uploaded it' });
    const left = await mark.count();
    if (left === 0) break;
    await mark.first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await expect(mark).toHaveCount(left - 1);
  }

  // The next week arrives.
  await page.goto(`${APP}#/c/${id}/import`);
  await page.getByRole('button', { name: /Amazon US, week after/ }).click();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText(/lines imported/)).toBeVisible({ timeout: 30_000 });

  await page.getByRole('link', { name: 'See what changed' }).click();
  await expect(page.getByRole('heading', { name: 'What happened next' })).toBeVisible();
  const amazon = page
    .locator('.result', { hasText: 'Amazon US' })
    .filter({ hasText: 'Spending stopped' });
  expect(await amazon.count()).toBeGreaterThan(3);

  // The client report.
  await page.goto(`${APP}#/c/${id}/reports`);
  await page.getByRole('button', { name: 'Write the report' }).click();
  await expect(
    page.getByRole('heading', { name: 'What we changed, and what happened' }),
  ).toBeVisible();
  await page.getByLabel('Opening note').fill('A steady week.');
  await page.getByRole('button', { name: 'Share with client' }).click();
  await expect(page.getByRole('status')).toContainText('Shared');
  await expect(page.locator('.report')).toContainText('A steady week.');
  await expect(page.locator('.report')).toContainText('not proof of the cause');
  await expect(page.locator('.report')).toContainText('Demo client');

  await page.goto(`${APP}#/c/${id}/log`);
  await expect(page.getByText(/entries are intact/)).toBeVisible();
  expect(errors).toEqual([]);
});

const waitForCount = async (page: Page): Promise<number> =>
  Number(await page.locator('.kinds button[aria-pressed=true] span').innerText());

test('decisions survive closing the page', async ({ page }) => {
  await openSample(page);
  const name = await title(page);
  await page.keyboard.press('a');
  await expect(page.locator('.receipt li').first()).toContainText(name);
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.locator('.receipt li').first()).toContainText(name);
});

test('each role sees its own version', async ({ page }) => {
  const id = await openSample(page);
  const be = async (role: string): Promise<void> => {
    await page
      .locator('.header')
      .getByRole('button', { name: /, (?:Owner|Approver|Analyst|Client)$/ })
      .click();
    await page
      .locator('.menu:popover-open')
      .getByRole('button', { name: new RegExp(`^${role}`) })
      .click();
  };
  await be('Analyst');
  await expect(page.getByRole('button', { name: /^Recommend/ })).toBeVisible();
  await page.keyboard.press('a');
  await expect(page.getByRole('status')).toContainText('Recommended');
  await page.goto(`${APP}#/c/${id}/uploads`);
  await expect(page.getByRole('button', { name: 'Make the file' })).toHaveCount(0);
  await be('Client');
  await expect(page.getByRole('heading', { name: /Reports for/ })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Client pages' })).toHaveCount(0);
  await page.goto(`${APP}#/c/${id}`);
  await expect(page.getByRole('heading', { name: /Reports for/ })).toBeVisible();
});

test('a file with bad lines says which ones and why, and an unknown file can be mapped by hand', async ({
  page,
}) => {
  const id = await openSample(page);
  await page.goto(`${APP}#/c/${id}/import`);
  const drop = (name: string, text: string): Promise<void> =>
    page
      .locator('input[type=file]')
      .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
  const head =
    'Search term,Match type,Added/Excluded,Campaign,Ad group,Impr.,Clicks,Currency code,Cost,Conversions,Conv. value,Day';
  await drop(
    'google.csv',
    `${head}\ndog sofa,Broad match,None,Search,Dogs,100,9,USD,4.50,1.00,40.00,2026-12-14\ndog couch,Broad match,None,Search,Dogs,100,9,USD,abc,0.00,0.00,2026-12-14\n`,
  );
  const card = page.getByRole('region', { name: 'google.csv' });
  await card.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(card.getByText('1 line imported')).toBeVisible();
  await page.getByRole('button', { name: '1 left out' }).click();
  await expect(page.getByRole('dialog')).toContainText('Cost is not a number: "abc".');
  await page.keyboard.press('Escape');

  await drop(
    'own.csv',
    'Zoekterm,Campagne,Kliks,Kosten,Bestellingen,Datum\nhondenbed,Bedden,12,6.50,0,2026-12-14\n',
  );
  const own = page.getByRole('region', { name: 'own.csv' });
  await own.getByLabel('What kind of report is it?').selectOption('google-search-terms');
  await expect(own.getByText(/Still needed/)).toBeVisible();
  for (const [field, column] of [
    ['Search term', 'Zoekterm'],
    ['Campaign', 'Campagne'],
    ['Clicks', 'Kliks'],
    ['Cost', 'Kosten'],
    ['Orders or conversions', 'Bestellingen'],
    ['Date', 'Datum'],
  ] as const) {
    await own
      .locator('label')
      .filter({ hasText: new RegExp(`^${field}`) })
      .first()
      .locator('select')
      .selectOption({ label: column });
  }
  await own.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(own.getByText('1 line imported')).toBeVisible();

  await drop('sheet.csv', '<!doctype html><html><body>Sign in</body></html>');
  await expect(page.getByText(/This is a web page, not a report/)).toBeVisible();
});

test('works on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSample(page);
  await page.getByRole('row').nth(1).click();
  const name = await title(page);
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.locator('.decide h1')).not.toHaveText(name);
  await page.getByRole('button', { name: 'All suggestions' }).click();
  await expect(page.getByRole('row').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('the checks: files are recognised, and each fault names its repair', async ({ page }) => {
  await page.goto(`${APP}?go=tracking`);
  await expect(page.getByRole('heading', { name: /Sales tracking has \d faults/ })).toBeVisible();
  await expect(page.locator('.found')).toContainText('Every sale is counted twice in Google Ads');
  await page.getByRole('button', { name: 'Show as a table' }).click();
  await expect(page.locator('.lines table tbody tr')).toHaveCount(28);
  await page.getByRole('button', { name: 'Performance Max' }).click();
  await expect(page.getByText(/You can see the search behind \d+% of the spend/)).toBeVisible();

  // A repaired export replaces the old one, and the fault is gone.
  const base = page.url().replace(/\/checks.*/, '');
  await page.goto(`${base}/import`);
  const days = Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2026, 10, 30 + i)));
  await page.locator('input[type=file]').setInputFiles({
    name: 'conversions.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      `Day,Conversion action,Conversions (by conv. time),Conv. value (by conv. time),Currency code\n${days.map((d, i) => `${d.toISOString().slice(0, 10)},Purchase,5.00,${150 + (i % 5)}.00,USD`).join('\n')}\n`,
    ),
  });
  await page.getByRole('button', { name: 'Add to the checks' }).click();
  await page.getByRole('link', { name: 'Open the checks' }).click({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: /Sales tracking/ })).toBeVisible();
  await expect(page.locator('.found')).not.toContainText('counted twice');

  await page.goto(`${base}/audit`);
  await expect(page.getByRole('heading', { name: 'A plan for 30 days' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Fix list for Excel' }).click();
  expect((await download).suggestedFilename()).toMatch(/fix-list-.*\.xlsx$/);
});

test('the first visit shows the demo before its database is ready, in the light', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  // The database file never arrives. The screens don't need it.
  await page.route('**/*.wasm', () => {});
  await page.goto(APP);
  await expect(page.getByRole('heading', { name: '6 clients' })).toBeVisible({ timeout: 5000 });
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
    'rgb(255, 226, 61)',
  );
  await page.getByRole('link', { name: 'Harborline Pets', exact: true }).click();
  await expect(page.locator('.decide h1')).toBeVisible();
  await page.goto(`${page.url()}/results`);
  await expect(page.locator('.result').first()).toBeVisible();
});

test('the scorecard: a step is done, the budget is set, and both are remembered', async ({
  page,
}) => {
  await page.goto(`${APP}?go=scorecard`);
  await expect(page.getByRole('heading', { name: /\d+ steps left this week/ })).toBeVisible();
  await expect(page.getByText(/Missed last week, and still due: stop "Prospecting/)).toBeVisible();
  const left = async (): Promise<number> =>
    Number(/\d+/.exec(await page.locator('main h1').innerText())?.[0]);
  const before = await left();
  await page.getByRole('button', { name: 'Mark as done: Prospecting | Gift ideas' }).click();
  await expect.poll(left).toBe(before - 1);
  await page.getByLabel('Monthly budget for Meta in USD').fill('1000');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/spent in December of \$1,000/)).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect.poll(left).toBe(before - 1);
  await expect(page.getByText(/spent in December of \$1,000/)).toBeVisible();

  const base = page.url().replace(/\/scorecard.*/, '');
  await page.goto(`${base}/checks/change`);
  await expect(
    page.getByRole('heading', { name: /Amazon US: ACOS (?:rose|fell|held)/ }),
  ).toBeVisible();
  await expect(page.locator('.causes li')).toHaveCount(6);
  await page.goto(`${base}/checks/meta`);
  await expect(page.locator('.found')).toContainText('is wearing out');
});
