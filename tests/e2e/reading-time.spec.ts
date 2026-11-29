import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { makeTitledZip } from './book-fixture';

async function todayMinutes(page: Page): Promise<number> {
  const text = (await page.locator('.library-today').textContent()) ?? '';
  const match = /Today · (\d+) min/.exec(text);
  expect(match, `unexpected today line: ${text}`).not.toBeNull();
  return Number(match?.[1]);
}

test('reading time accumulates per book and for today', async ({ page }, testInfo) => {
  const path = testInfo.outputPath('reading-time.epub');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, makeTitledZip('Timed Book'));

  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(path);
  await expect(page.locator('[data-pair-id="p1"]')).toBeVisible();

  // One visit earns at least the grace minute, even without a scroll.
  await page.getByRole('button', { name: 'Library' }).click();
  const first = await todayMinutes(page);
  expect(first).toBeGreaterThanOrEqual(1);
  await expect(page.locator('.book-card .book-note')).toContainText(/Read \d+ min/);

  // The total survives a reload.
  await page.reload();
  expect(await todayMinutes(page)).toBe(first);

  // A second visit adds another session to both totals.
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await expect(page.locator('[data-pair-id="p1"]')).toBeVisible();
  await page.getByRole('button', { name: 'Library' }).click();
  const second = await todayMinutes(page);
  expect(second).toBeGreaterThan(first);

  // Deleting the book forgets its own total, not the day's reading log.
  const beforeDelete = await page.locator('.library-today').textContent();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.locator('.delete-button').click();
  await expect(page.locator('.book-card')).toHaveCount(0);
  await expect(page.locator('.library-today')).toHaveText(beforeDelete ?? '');
});
