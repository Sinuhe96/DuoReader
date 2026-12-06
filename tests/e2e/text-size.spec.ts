import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

import { makeBookZip } from './book-fixture';

/**
 * `Text size` tops out at 28 px (0.25.0, was 24). The sheet's slider and
 * `normalizeSettings` share one range, so the knob must reach the value the
 * reader type actually renders.
 */
test('the text size slider reaches 28 px and renders it', async ({ page }, testInfo) => {
  const fixture = testInfo.outputPath('text-size.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(fixture, makeBookZip());
  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(fixture);
  await expect(page.locator('[data-pair-id="p1"]')).toBeVisible();

  await page.getByRole('button', { name: 'Reading settings' }).click();
  const settings = page.locator('.settings-dialog');
  await expect(settings).toBeVisible();
  const slider = settings.locator('input[type="range"]').first();
  await expect(slider).toHaveAttribute('min', '16');
  await expect(slider).toHaveAttribute('max', '28');

  await slider.evaluate((element: HTMLInputElement) => {
    element.value = '28';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(settings.locator('output').first()).toHaveText('28 px');
  await settings.getByRole('button', { name: 'Done', exact: true }).click();

  const rendered = await page.evaluate(() => ({
    variable: getComputedStyle(document.documentElement)
      .getPropertyValue('--reader-size')
      .trim(),
    source: getComputedStyle(document.querySelector('.pair .src') as HTMLElement).fontSize,
  }));
  expect(rendered).toEqual({ variable: '28px', source: '28px' });
});
