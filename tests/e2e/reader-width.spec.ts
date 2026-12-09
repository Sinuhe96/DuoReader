import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

import { makeTitledZip } from './book-fixture';

test('a long book title does not widen the reading screen past the viewport', async ({
  page,
}, testInfo) => {
  const fixturePath = testInfo.outputPath('long-title-reader.epub');
  await mkdir(dirname(fixturePath), { recursive: true });
  await writeFile(
    fixturePath,
    makeTitledZip(
      'Mademoiselle Fifi and Other Stories--Bilingual Edition (English / French)',
    ),
  );

  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(fixturePath);
  await expect(page.locator('.reader')).toBeVisible();

  const layout = await page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const title = document.querySelector('.heading h1') as HTMLElement | null;
    const bar = document.querySelector('.topbar') as HTMLElement | null;
    const app = document.getElementById('app') as HTMLElement | null;
    if (!title || !bar || !app) return null;
    return {
      viewport,
      bodyScroll: document.body.scrollWidth,
      barWidth: bar.getBoundingClientRect().width,
      appWidth: app.getBoundingClientRect().width,
      title: {
        client: title.clientWidth,
        scroll: title.scrollWidth,
        overflow: getComputedStyle(title).textOverflow,
      },
    };
  });

  expect(layout).not.toBeNull();
  if (!layout) return;
  expect(layout.barWidth).toBeLessThanOrEqual(layout.viewport);
  expect(layout.appWidth).toBeLessThanOrEqual(layout.viewport);
  expect(layout.bodyScroll).toBeLessThanOrEqual(layout.viewport);
  expect(layout.title.scroll).toBeGreaterThan(layout.title.client);
  expect(layout.title.overflow).toBe('ellipsis');
});
