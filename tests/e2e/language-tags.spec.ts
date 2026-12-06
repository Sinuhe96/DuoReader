import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

import { makeParagraphZip } from './book-fixture';

/**
 * A page reader (VoiceOver's `Speak Screen`, Safari's `Read Aloud`) picks one
 * voice from the document language and then speaks every line in it unless a
 * line says otherwise. The document therefore has to be the book's source
 * language while a chapter is open, and back to the app's own language on the
 * shelf — a fixed `lang="en"` read Vietnamese with an English voice.
 */
test('the document speaks the book while reading and the app on the shelf', async ({
  page,
}, testInfo) => {
  const fixturePath = testInfo.outputPath('lang.epub');
  await mkdir(dirname(fixturePath), { recursive: true });
  await writeFile(fixturePath, makeParagraphZip());

  await page.goto('./');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  await page.locator('input[type="file"]').setInputFiles(fixturePath);
  await expect(page.locator('[data-pair-id="10:0:18"]')).toBeVisible();
  // The pair fixture is German source, English translation.
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');

  // Neither line is ambiguous below that: each carries its own tag, and the
  // chrome around the story is marked as the app's English.
  const lines = await page.evaluate(() => ({
    source: document.querySelector('.pair .src')?.getAttribute('lang') ?? null,
    target: document.querySelector('.pair .tgt')?.getAttribute('lang') ?? null,
    meta: document.querySelector('.meta')?.getAttribute('lang') ?? null,
    end: document.querySelector('.chapter-end')?.getAttribute('lang') ?? null,
  }));
  expect(lines).toEqual({ source: 'de', target: 'en', meta: 'en', end: 'en' });

  await page.getByRole('button', { name: 'Library' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
