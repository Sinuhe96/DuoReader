import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

import { makeParagraphZip } from './book-fixture';
import { choose } from './sheet';

/**
 * A page reader (VoiceOver's `Speak Screen`, Safari's `Read Aloud`) picks one
 * voice from the document language and speaks the page in it. Two rules follow:
 * the document must name the book's language while a chapter is open (a fixed
 * `lang="en"` read Vietnamese with an English voice), and it must name a
 * language the page actually contains — declaring the source on a page that
 * renders only the translation presented an empty page to the OS reader.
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

/**
 * The declared language must name a line that is on the page. The reader tags
 * both `<html>` and `.reader` with the primary line's language, so a mode that
 * hides the source must declare the translation instead of the source: a page
 * tagged `de` that renders no German is the blank page an OS reader showed.
 */
test('the declared language is always one the page renders', async ({ page }, testInfo) => {
  const fixturePath = testInfo.outputPath('lang-modes.epub');
  await mkdir(dirname(fixturePath), { recursive: true });
  await writeFile(fixturePath, makeParagraphZip());

  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(fixturePath);
  await expect(page.locator('[data-pair-id="10:0:18"]')).toBeVisible();

  const declared = async () =>
    page.evaluate(() => ({
      document: document.documentElement.lang,
      reader: document.querySelector('.reader')?.getAttribute('lang') ?? null,
      rendered: Array.from(document.querySelectorAll('.chapter .src, .chapter .tgt'))
        .map((line) => line.getAttribute('lang'))
        .filter((lang): lang is string => Boolean(lang)),
    }));

  // Both languages, source first: German leads, and both are on the page.
  let state = await declared();
  expect(state.document).toBe('de');
  expect(state.reader).toBe('de');
  expect(state.rendered).toContain('de');

  await page.getByRole('button', { name: 'Reading settings' }).click();
  await choose(page, 'languages', 'Translation only');
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  // Translation only: the source is not in the DOM at all, so nothing may
  // claim to be German — neither the document nor the reader container.
  state = await declared();
  expect(state.rendered.length).toBeGreaterThan(0);
  expect(state.rendered.every((lang) => lang === 'en')).toBe(true);
  expect(state.document).toBe('en');
  expect(state.reader).toBe('en');

  await page.getByRole('button', { name: 'Reading settings' }).click();
  await choose(page, 'languages', 'Source only');
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  state = await declared();
  expect(state.rendered.length).toBeGreaterThan(0);
  expect(state.rendered.every((lang) => lang === 'de')).toBe(true);
  expect(state.document).toBe('de');
  expect(state.reader).toBe('de');

  // Both languages led by the translation: English is the primary line.
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await choose(page, 'languages', 'Both languages');
  await choose(page, 'order', 'Translation first');
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  state = await declared();
  expect(state.document).toBe('en');
  expect(state.reader).toBe('en');
  expect(state.rendered).toContain('de');
});
