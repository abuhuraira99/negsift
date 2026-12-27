import { expect, test } from '@playwright/test';

const APP = 'http://localhost:5193/app/';

test('sign up, add a client, invite a colleague, and stay separate', async ({ page, browser }) => {
  const stamp = Date.now();
  await page.goto(APP);
  await page.getByRole('button', { name: 'Open an account' }).click();
  await page.getByLabel('Agency').fill('North Agency');
  await page.getByLabel('Your name').fill('Nora');
  await page.getByLabel('Email').fill(`nora${stamp}@example.com`);
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Open account' }).click();
  await expect(page.getByRole('alert')).toContainText('at least 12 characters');
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Open account' }).click();
  await expect(page.getByRole('heading', { name: 'Add your first client' })).toBeVisible();
  await page.getByRole('button', { name: 'Add a client' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Corner Shop');
  await page.getByRole('dialog').getByRole('button', { name: 'Add client' }).click();
  await expect(page.getByRole('heading', { name: 'Settings for Corner Shop' })).toBeVisible();

  await page.goto(`${APP}#/agency`);
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await page.getByLabel('Their email').fill(`omar${stamp}@example.com`);
  await page.getByRole('button', { name: 'Make a link' }).click();
  const link = await page.locator('dialog .paste').innerText();

  const other = await (await browser.newContext()).newPage();
  await other.goto(link);
  await other.getByLabel('Your name').fill('Omar');
  await other.getByLabel('Password').fill('another long password');
  await other.getByRole('button', { name: 'Join' }).click();
  await expect(other.getByRole('link', { name: 'Corner Shop' })).toBeVisible();

  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(`${APP}?sample`);
  await expect(stranger.getByRole('heading', { name: '6 clients' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(stranger.getByText('Corner Shop')).toHaveCount(0);

  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name.includes('negsift'))).toMatchObject({
    httpOnly: true,
    sameSite: 'Lax',
  });
});
