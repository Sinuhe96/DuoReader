import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { makeWordBookZip } from './book-fixture';

/** Tapping the middle of a word resolves it, so the sheet opens on Word. */
async function tapWord(page: Page, needle: string): Promise<void> {
  const point = await page.evaluate((text: string) => {
    const line = document.querySelector('.pair .src');
    if (!line) throw new Error('Missing .pair .src');
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const textNode = node as Text;
      const index = textNode.data.indexOf(text);
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(textNode, index);
      range.setEnd(textNode, index + text.length);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0) continue;
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    throw new Error('Text not found: ' + text);
  }, needle);
  await page.mouse.click(point.x, point.y);
}

/**
 * The diagnostics layer exists for failures CI cannot reproduce: the reader
 * turns logging on, does the thing that misbehaves, and exports a file. So the
 * test proves the three parts — the level is stored and survives a reload,
 * a recorded action is visible in the panel, and Export hands over a text file
 * carrying the build identity.
 */
test('diagnostics logs actions and exports them as a text file', async ({ page }, testInfo) => {
  const fixture = testInfo.outputPath('diagnostics.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(
    fixture,
    makeWordBookZip('Log Book', 'de', [['Der Hund schläft hier.', 'The dog sleeps here.']]),
  );
  await page.goto('/DuoReader/');
  await page.locator('input[type="file"]').setInputFiles(fixture);
  await expect(page.locator('.pair[data-pair-id="p1"]')).toBeVisible();

  await page.locator('.settings-button').click();
  const sheet = page.locator('.settings-dialog');
  await sheet.getByRole('button', { name: /Diagnostics/ }).click();

  const toggle = sheet.locator('#settings-log-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.locator('#settings-log-toggle-value')).toHaveText('On');

  // A recorded action shows up in the preview, which is what the reader sees
  // before deciding to export.
  await sheet.locator('.log-clear').click();
  await expect(sheet.locator('#settings-log-preview')).toHaveText('Nothing recorded yet.');
  await expect(sheet.locator('#settings-log-count')).toHaveText('0 entries kept');
  await toggle.click();
  await toggle.click();
  await expect(sheet.locator('#settings-log-count')).not.toHaveText('0 entries kept');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    sheet.getByRole('button', { name: 'Export diagnostics' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^linguet-log-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.txt$/);
  const text = await readFile(await download.path(), 'utf8');
  expect(text).toContain('Linguet diagnostics');
  expect(text).toMatch(/^version \d+\.\d+\.\d+ · build \d+/m);
  expect(text).toContain('level detailed');
  expect(text).toMatch(/diagnostics: Detailed logging (on|off)/);

  // The level is a stored setting, so a reload keeps recording without asking.
  await page.reload();
  await expect(page.locator('.book-card')).toBeVisible();
  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('duoreader');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const record = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction('settings', 'readonly');
      const request = tx.objectStore('settings').get('reader');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return record;
  });
  expect(stored).toMatchObject({ diagnostics: 'detailed' });
});

/**
 * Failures are kept at the basic level, which is on for everyone: a caught
 * exception that CI never saw is exactly what a report needs.
 */
test('a failure reaches the log without detailed logging', async ({ page }, testInfo) => {
  const fixture = testInfo.outputPath('basic-log.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(
    fixture,
    makeWordBookZip('Basic Log', 'de', [['Der Hund schläft hier.', 'The dog sleeps here.']]),
  );
  await page.goto('/DuoReader/');
  await page.locator('input[type="file"]').setInputFiles(fixture);
  await expect(page.locator('.pair[data-pair-id="p1"]')).toBeVisible();

  // Break the annotation store, then take the reader route that writes to it.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function failingPut(
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ): IDBRequest<IDBValidKey> {
      if (this.name === 'annotations') throw new Error('log probe');
      return original.apply(this, args);
    };
  });

  await tapWord(page, 'Hund');
  const sheet = page.locator('.learning-dialog');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('tab', { name: 'Sentence' }).click();
  await sheet.getByRole('textbox', { name: 'Note' }).fill('A note that cannot be stored.');
  await sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(sheet).toBeHidden({ timeout: 2000 });

  await page.locator('.settings-button').click();
  const settings = page.locator('.settings-dialog');
  await settings.getByRole('button', { name: /Diagnostics/ }).click();
  // Detailed logging is still off, so only the failure is there.
  await expect(settings.locator('#settings-log-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(settings.locator('#settings-log-preview')).toContainText('note');
});
