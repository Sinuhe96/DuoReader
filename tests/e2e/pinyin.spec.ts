import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

import { makeFrenchIpaZip, makePinyinZip } from './book-fixture';
import { choose } from './sheet';

test('IPA/pinyin sits above the source only when asked', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('./');

  const fixturePath = testInfo.outputPath('pinyin.epub');
  await mkdir(dirname(fixturePath), { recursive: true });
  await writeFile(fixturePath, makePinyinZip());
  await page.locator('input[type="file"]').setInputFiles(fixturePath);

  // Off by default: a book that carries IPA/pinyin renders exactly as before.
  await expect(page.locator('.pair')).toHaveCount(3);
  await expect(page.locator('.ipa-pinyin')).toHaveCount(0);

  await page.getByRole('button', { name: 'Reading settings' }).click();
  await choose(page, 'ipa-pinyin', 'Above source');

  const firstPair = page.locator('.pair').first();
  await expect(page.locator('.ipa-pinyin')).toHaveCount(2);
  await expect(firstPair.locator('.ipa-pinyin')).toHaveText('Hěn jiǔ yǐqián');
  expect(await firstPair.locator('.ipa-pinyin').getAttribute('lang')).toBe('zh-Latn');

  // The line is smaller than the source and sits above its text.
  const geometry = await firstPair.locator('.src').evaluate((element) => {
    const ipaPinyin = element.querySelector('.ipa-pinyin') as HTMLElement;
    const textNode = Array.from(element.childNodes).find(
      (node) => node.nodeType === Node.TEXT_NODE,
    );
    const range = document.createRange();
    if (textNode) range.selectNodeContents(textNode);
    return {
      ipaPinyinBottom: ipaPinyin.getBoundingClientRect().bottom,
      textTop: range.getBoundingClientRect().top,
      ipaPinyinSize: Number.parseFloat(getComputedStyle(ipaPinyin).fontSize),
      sourceSize: Number.parseFloat(getComputedStyle(element).fontSize),
    };
  });
  expect(geometry.ipaPinyinBottom).toBeLessThanOrEqual(geometry.textTop + 1);
  expect(geometry.ipaPinyinSize).toBeLessThan(geometry.sourceSize);

  // The third sentence has no pinyin and gets no line.
  const lastPair = page.locator('.pair').last();
  await expect(lastPair.locator('.ipa-pinyin')).toHaveCount(0);

  // Paragraph mode joins the annotated sentences into one line per paragraph.
  const paragraphs = page.locator('.paragraph');
  await choose(page, 'display', 'Paragraph');
  await expect(paragraphs).toHaveCount(2);
  await expect(paragraphs.first().locator('.ipa-pinyin')).toHaveText(
    'Hěn jiǔ yǐqián yǒu yí gè háizi',
  );
  await expect(paragraphs.nth(1).locator('.ipa-pinyin')).toHaveCount(0);

  // Translation only hides the source, and the pinyin with it.
  await choose(page, 'languages', 'Translation only');
  await expect(page.locator('.src')).toHaveCount(0);
  await expect(page.locator('.ipa-pinyin')).toHaveCount(0);
  await choose(page, 'languages', 'Both languages');
  await expect(paragraphs.first().locator('.ipa-pinyin')).toHaveCount(1);

  await page.getByRole('button', { name: 'Done' }).click();

  // The choice survives a reload.
  await page.reload();
  await page.getByRole('button', { name: 'Read' }).click();
  await expect(page.locator('.paragraph').first().locator('.ipa-pinyin')).toHaveText(
    'Hěn jiǔ yǐqián yǒu yí gè háizi',
  );

  expect(pageErrors).toEqual([]);
});

test('a non-Chinese IPA line is tagged with the fonipa variant', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('./');

  const fixturePath = testInfo.outputPath('ipa.epub');
  await mkdir(dirname(fixturePath), { recursive: true });
  await writeFile(fixturePath, makeFrenchIpaZip());
  await page.locator('input[type="file"]').setInputFiles(fixturePath);

  await page.getByRole('button', { name: 'Reading settings' }).click();
  await choose(page, 'ipa-pinyin', 'Above source');

  const line = page.locator('.ipa-pinyin').first();
  await expect(line).toHaveText('œ̃ ʒuʁ tʁɛ ʃo');
  expect(await line.getAttribute('lang')).toBe('fr-fonipa');

  await page.getByRole('button', { name: 'Done' }).click();
  expect(pageErrors).toEqual([]);
});
