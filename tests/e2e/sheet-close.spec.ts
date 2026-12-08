import { mkdir, writeFile } from 'node:fs/promises';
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
    throw new Error(`Text not found: ${text}`);
  }, needle);
  await page.mouse.click(point.x, point.y);
}

test('a sheet closes on the gesture even when its write fails', async ({ page }, testInfo) => {
  const fixture = testInfo.outputPath('sheet-close.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(
    fixture,
    makeWordBookZip('Sheet Close', 'de', [['Der Hund bleibt hier.', 'The dog stays here.']]),
  );
  await page.goto('/DuoReader/');
  await page.locator('input[type="file"]').setInputFiles(fixture);
  await expect(page.locator('.pair[data-pair-id="p1"]')).toBeVisible();

  // A typed note makes Done wait on an IndexedDB transaction. Fail that write
  // outright, which is the device symptom `Done` never closing: the close must
  // not depend on storage at all.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function failingPut(
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ): IDBRequest<IDBValidKey> {
      if (this.name === 'annotations') throw new Error('storage unavailable');
      return original.apply(this, args);
    };
  });

  await tapWord(page, 'bleibt');
  const sheet = page.locator('.learning-dialog');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('tab', { name: 'Sentence' }).click();
  await sheet.getByRole('textbox', { name: 'Note' }).fill('a note that cannot be stored');
  await sheet.getByRole('button', { name: 'Done', exact: true }).click();

  await expect(sheet).toBeHidden({ timeout: 2000 });
  // The reading screen is still usable: the chapter was not left half-rendered.
  await expect(page.locator('.pair[data-pair-id="p1"]')).toBeVisible();
  await page.getByRole('button', { name: 'Library' }).click();
  await expect(page.locator('.book-card')).toBeVisible();
});
