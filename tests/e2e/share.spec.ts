import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

import { makeParagraphZip } from './book-fixture';

declare global {
  interface Window {
    /** The payloads the stubbed share sheet received. */
    __shared?: { title?: string; text?: string }[];
    /** The texts the stubbed clipboard received. */
    __copied?: string[];
  }
}

/**
 * Share hands the open chapter to another app through the system share sheet.
 * `navigator.share` is stubbed the way iOS presents it — the call is what we
 * assert on, not the sheet — and the text it receives must be the chapter, in
 * the language the reader picked, with no IPA line and no other chapter.
 */
test('share sends one chapter, in the picked language, to the share sheet', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    window.__shared = [];
    Object.defineProperty(navigator, 'share', {
      value: (data: { title?: string; text?: string }) => {
        window.__shared?.push(data);
        return Promise.resolve();
      },
      configurable: true,
    });
  });

  const fixturePath = testInfo.outputPath('share.epub');
  await mkdir(dirname(fixturePath), { recursive: true });
  await writeFile(fixturePath, makeParagraphZip());

  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(fixturePath);
  await expect(page.locator('[data-pair-id="10:0:18"]')).toBeVisible();

  await page.getByRole('button', { name: 'Share this chapter as text' }).click();
  const dialog = page.locator('.share-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Share German' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Share English' })).toBeVisible();
  // The sheet says what will happen, and the chapter name is not a second title.
  await expect(dialog.locator('.share-lead')).toHaveText(
    'Chapter 1 · sent as plain text, to the app you pick',
  );

  await dialog.getByRole('button', { name: 'Share English' }).click();
  await expect(dialog).toHaveCount(0);

  const shared = await page.evaluate(() => window.__shared ?? []);
  expect(shared).toHaveLength(1);
  expect(shared[0].title).toBe('Paragraph Probe — Chapter 1');
  expect(shared[0].text).toBe('Now I tell the story.\n\nCan you swim? asked Grandma.');
});

test('an iPhone-width bar fits the share control without widening the page', async ({
  page,
}, testInfo) => {
  const fixturePath = testInfo.outputPath('share-bar.epub');
  await mkdir(dirname(fixturePath), { recursive: true });
  await writeFile(fixturePath, makeParagraphZip());

  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(fixturePath);
  await expect(page.locator('[data-pair-id="10:0:18"]')).toBeVisible();

  const bar = await page.evaluate(() => {
    const controls = document.querySelector('.controls');
    if (!controls) throw new Error('Missing .controls');
    const buttons = Array.from(controls.querySelectorAll('button'));
    return {
      pageWidth: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
      rows: new Set(buttons.map((button) => button.getBoundingClientRect().top)).size,
      right: Math.max(...buttons.map((button) => button.getBoundingClientRect().right)),
    };
  });
  expect(bar.pageWidth).toBeLessThanOrEqual(bar.viewport);
  expect(bar.right).toBeLessThanOrEqual(bar.viewport);
  // One row of controls at 390 px: `Chapters`, `Share`, `Aa`, `Library`.
  expect(bar.rows).toBe(1);
});

test('without the share sheet the chapter is copied instead', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    window.__copied = [];
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: (text: string) => {
          window.__copied?.push(text);
          return Promise.resolve();
        },
      },
      configurable: true,
    });
  });

  const fixturePath = testInfo.outputPath('share-copy.epub');
  await mkdir(dirname(fixturePath), { recursive: true });
  await writeFile(fixturePath, makeParagraphZip());

  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(fixturePath);
  await expect(page.locator('[data-pair-id="10:0:18"]')).toBeVisible();

  await page.getByRole('button', { name: 'Share this chapter as text' }).click();
  const dialog = page.locator('.share-dialog');
  await dialog.getByRole('button', { name: 'Share German' }).click();

  await expect(dialog.locator('.share-status')).toHaveText(
    'Copied — paste it into the app that reads aloud.',
  );
  await expect(dialog.locator('.share-status')).toHaveAttribute('data-tone', 'success');
  // The sheet stays open with the note, so the reader can finish on a device
  // where the share sheet never appeared.
  await expect(dialog).toBeVisible();

  const copied = await page.evaluate(() => window.__copied ?? []);
  expect(copied).toEqual([
    'Jetzt erzähle ich die Geschichte.\n\n»Kannst du schwimmen?«, fragte Oma.',
  ]);
});
