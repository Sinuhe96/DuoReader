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

/** Reads the per-book total straight from the `reading` store. */
async function readingSeconds(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const open = indexedDB.open('duoreader');
    const opened = Promise.withResolvers<IDBDatabase>();
    open.onsuccess = () => opened.resolve(open.result);
    open.onerror = () => opened.reject(open.error);
    const db = await opened.promise;
    const read = Promise.withResolvers<{ seconds: number }[]>();
    const request = db.transaction('reading', 'readonly').objectStore('reading').getAll();
    request.onsuccess = () => read.resolve(request.result as { seconds: number }[]);
    request.onerror = () => read.reject(request.error);
    const rows = await read.promise;
    db.close();
    return rows[0]?.seconds ?? 0;
  });
}

test('an interactive end keeps the measured span without the grace minute', async ({
  page,
}, testInfo) => {
  const path = testInfo.outputPath('interactive.epub');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, makeTitledZip('Interactive Book'));

  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(path);
  await expect(page.locator('[data-pair-id="p1"]')).toBeVisible();

  // The Library tap is the last interaction; the span is over one second, so it
  // rounds to one minute. No grace minute is added on top.
  await page.waitForTimeout(1_200);
  await page.getByRole('button', { name: 'Library' }).click();
  await expect(page.locator('.library-today')).toHaveText('Today · 1 min');
  await expect(page.locator('.book-card .book-note')).toContainText('Read 1 min');
});

test('an idle end adds the grace minute to the measured span', async ({ page }, testInfo) => {
  const path = testInfo.outputPath('idle.epub');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, makeTitledZip('Idle Book'));

  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(path);
  await expect(page.locator('[data-pair-id="p1"]')).toBeVisible();

  // Record an interaction after one second, then let the app go away without
  // another: one rounded minute plus the grace minute, so 120 seconds.
  await page.waitForTimeout(1_200);
  await page.evaluate(() => {
    document
      .querySelector('main.reader')
      ?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    window.dispatchEvent(new Event('pagehide'));
  });
  await expect.poll(() => readingSeconds(page)).toBe(120);
});

test('reading time accumulates per book and for today', async ({ page }, testInfo) => {
  const path = testInfo.outputPath('reading-time.epub');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, makeTitledZip('Timed Book'));

  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(path);
  await expect(page.locator('[data-pair-id="p1"]')).toBeVisible();

  // One visit of more than a second earns its rounded minute.
  await page.waitForTimeout(1_200);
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
  await page.waitForTimeout(1_200);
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
