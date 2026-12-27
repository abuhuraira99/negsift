import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export const APP = 'http://localhost:5192/app/';

/** Opens the sample workspace and goes to one client's queue. Returns the client's ID. */
export async function openSample(page: Page): Promise<string> {
  await page.goto(APP);
  await page.getByRole('link', { name: 'Harborline Pets', exact: true }).click({ timeout: 60_000 });
  await expect(page.getByRole('row').first()).toBeVisible();
  return /#\/c\/([^/]+)/.exec(page.url())?.[1] ?? '';
}
