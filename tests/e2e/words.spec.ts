import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  makeGlossaryChapterZip,
  makeWordBookZip,
  makeWordBookZip2,
} from './book-fixture';

/** Click the middle of a visible word, so the app's caret resolves it. */
async function tapText(page: Page, selector: string, needle: string): Promise<void> {
  const point = await page.evaluate(
    ({ selector: query, needle: text }) => {
      const line = document.querySelector(query);
      if (!line) throw new Error(`Missing ${query}`);
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const textNode = node as Text;
        const index = textNode.data.indexOf(text);
        if (index < 0) continue;
        const range = document.createRange();
        range.setStart(textNode, index);
        range.setEnd(textNode, index + text.length);
        const rect = range.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }
      throw new Error(`Text not found: ${text}`);
    },
    { selector, needle },
  );
  await page.mouse.click(point.x, point.y);
}

async function importBook(page: Page, path: string): Promise<void> {
  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(path);
  await expect(page.locator('.pair[data-pair-id="p1"]')).toBeVisible();
}

async function saveWord(page: Page, selector: string, word: string): Promise<void> {
  await tapText(page, selector, word);
  const sheet = page.locator('.learning-dialog');
  await expect(sheet.getByRole('heading', { name: word })).toBeVisible();
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet.locator('.learning-status')).toHaveText('Saved ✓');
  await sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(sheet).toBeHidden();
}

async function openWords(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Words' }).click();
  await expect(page.locator('.words-dialog').getByRole('heading', { name: 'Words' })).toBeVisible();
}

test('the Words sheet opens one pair, filters, and exports its CSV', async ({
  page,
}, testInfo) => {
  const fixture = testInfo.outputPath('words-de.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(
    fixture,
    makeWordBookZip('Hausbuch', 'de', [
      ['Das Haus ist alt.', 'The house is old.'],
      ['Der Hund bellt laut.', 'The dog barks loudly.'],
    ]),
  );
  await importBook(page, fixture);
  await saveWord(page, '.pair[data-pair-id="p1"] .src', 'Haus');
  await saveWord(page, '.pair[data-pair-id="p2"] .src', 'Hund');

  await openWords(page);
  const sheet = page.locator('.words-dialog');
  await expect(sheet.locator('.words-lead')).toHaveText('1 language pair · 2 words');
  const card = sheet.locator('.words-pair').filter({ hasText: 'German → English' });
  await expect(card).toContainText('de → en');
  await expect(card).toContainText('not exported');
  await expect(card.locator('.words-count b')).toHaveText('2');

  await card.click();
  await expect(sheet.getByRole('heading', { name: 'German → English' })).toBeVisible();
  await expect(sheet.locator('.words-row')).toHaveCount(2);

  const search = sheet.getByRole('searchbox', { name: 'Search saved words' });
  await search.fill('hund');
  await expect(sheet.locator('.words-row')).toHaveCount(1);
  await expect(sheet.locator('.words-row')).toContainText('Hund');
  const controls = await sheet.evaluate((dialog) => {
    const height = (selector: string): number =>
      dialog.querySelector(selector)?.getBoundingClientRect().height ?? 0;
    return {
      chip: height('.words-chip'),
      search: height('.words-search'),
      export: height('.words-export'),
      done: height('.words-done'),
    };
  });
  for (const [name, height] of Object.entries(controls)) {
    expect(height, `${name} is one tap target tall`).toBeGreaterThanOrEqual(43.5);
  }
  await search.fill('zzz');
  await expect(sheet.locator('.words-empty')).toHaveText('No saved words match this search.');
  await search.fill('');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    sheet.getByRole('button', { name: 'Export 2 words as CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^de-en-words-\d{4}-\d{2}-\d{2}\.csv$/);
  const path = await download.path();
  const csv = await readFile(path, 'utf8');
  expect(
    csv.startsWith(
      '\uFEFFWord,Surface,Context,Translation,Entry,Book,Chapter,Created,Note\r\n',
    ),
  ).toBe(true);
  expect(csv).toContain('Haus');
  expect(csv).toContain('The house is old.');

  await expect(sheet.locator('.words-status-line')).toHaveText('Exported 2 words ✓');
  await expect(sheet.getByRole('button', { name: 'Exported 2' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Exported 2' }).click();
  await expect(sheet.locator('.words-row')).toHaveCount(2);

  await sheet.getByRole('button', { name: '‹ Words' }).click();
  await expect(sheet.getByRole('heading', { name: 'Words' })).toBeVisible();
  await expect(sheet.locator('.words-pair')).toContainText('exported');

  await sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  // Boot starts on the Library screen; the stored export state must survive it.
  await page.getByRole('button', { name: 'Words' }).click();
  await expect(page.locator('.words-pair')).toContainText('exported');
});

test('word lists stay separated by language pair', async ({ page }, testInfo) => {
  const german = testInfo.outputPath('words-de-2.epub');
  const vietnamese = testInfo.outputPath('words-vi.epub');
  await mkdir(dirname(german), { recursive: true });
  await writeFile(
    german,
    makeWordBookZip('Hausbuch', 'de', [['Das Haus ist alt.', 'The house is old.']]),
  );
  await writeFile(
    vietnamese,
    makeWordBookZip('Chú mèo', 'vi', [
      ['Con mèo ngồi trên mái nhà.', 'The cat sits on the roof.'],
    ]),
  );

  await importBook(page, german);
  await saveWord(page, '.pair[data-pair-id="p1"] .src', 'Haus');

  await page.getByRole('button', { name: 'Library' }).click();
  await page.locator('input[type="file"]').setInputFiles(vietnamese);
  await expect(page.locator('.pair[data-pair-id="p1"]')).toBeVisible();
  await saveWord(page, '.pair[data-pair-id="p1"] .src', 'mèo');

  await openWords(page);
  const sheet = page.locator('.words-dialog');
  await expect(sheet.locator('.words-lead')).toHaveText('2 language pairs · 2 words');
  await expect(sheet.locator('.words-pair')).toHaveCount(2);

  await sheet.locator('.words-pair').filter({ hasText: 'Vietnamese → English' }).click();
  await expect(sheet.getByRole('heading', { name: 'Vietnamese → English' })).toBeVisible();
  await expect(sheet.locator('.words-row')).toHaveCount(1);
  await expect(sheet.locator('.words-row')).toContainText('mèo');

  await sheet.getByRole('searchbox', { name: 'Search saved words' }).fill('Haus');
  await expect(sheet.locator('.words-empty')).toHaveText('No saved words match this search.');
  await expect(sheet.getByRole('button', { name: 'Export 0 words as CSV' })).toBeDisabled();
});

test('a saved word opens its sentence and its note, then jumps back to it', async ({
  page,
}, testInfo) => {
  const fixture = testInfo.outputPath('words-detail.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(
    fixture,
    makeWordBookZip('Hausbuch', 'de', [
      ['Das Haus ist alt.', 'The house is old.'],
      ['Der Hund bellt laut.', 'The dog barks loudly.'],
      // Enough sentences below the second pair to make the jump scrollable.
      ...Array.from(
        { length: 12 },
        (_, index) =>
          [`Füllsatz ${index + 1}.`, `Filler sentence ${index + 1}.`] as [string, string],
      ),
    ]),
  );
  await importBook(page, fixture);
  await saveWord(page, '.pair[data-pair-id="p1"] .src', 'Haus');
  await saveWord(page, '.pair[data-pair-id="p2"] .src', 'Hund');

  // The note belongs to the sentence, not to the word record.
  await tapText(page, '.pair[data-pair-id="p2"] .src', 'bellt');
  const learning = page.locator('.learning-dialog');
  await learning.waitFor({ state: 'visible' });
  const sentenceTab = learning.getByRole('tab', { name: /^(Sentence|Passage)$/ });
  if ((await sentenceTab.count()) > 0) await sentenceTab.click();
  await learning.getByRole('textbox', { name: 'Note' }).fill('A loud dog.');
  await learning.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(learning).toBeHidden();

  // Stored position stays on the first sentence, so a jump to the second shows.
  await page.evaluate(() => {
    const app = document.querySelector('#app');
    if (app) app.scrollTop = 0;
  });
  await page.waitForTimeout(600);

  await openWords(page);
  const sheet = page.locator('.words-dialog');
  await sheet.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  const search = sheet.getByRole('searchbox', { name: 'Search saved words' });
  await search.fill('hund');
  await expect(sheet.locator('.words-row')).toHaveCount(1);
  const rowHeight = await sheet
    .locator('.words-open')
    .evaluate((element) => element.getBoundingClientRect().height);
  expect(rowHeight).toBeGreaterThanOrEqual(43.5);
  await sheet.locator('.words-open').click();

  await expect(sheet.getByRole('heading', { name: 'Hund' })).toBeVisible();
  const context = sheet.locator('.words-context');
  await expect(context).toContainText('Der Hund bellt laut.');
  await expect(context).toContainText('The dog barks loudly.');
  await expect(context.locator('.words-detail-word')).toHaveText('Hund');
  await expect(sheet.locator('.words-detail-note')).toHaveText('A loud dog.');
  const jumpHeight = await sheet
    .getByRole('button', { name: 'Go to word' })
    .evaluate((element) => element.getBoundingClientRect().height);
  expect(jumpHeight).toBeGreaterThanOrEqual(43.5);

  // Back keeps the search: a word is not hunted twice.
  await sheet.getByRole('button', { name: /German → English/ }).click();
  await expect(search).toHaveValue('hund');
  await expect(sheet.locator('.words-row')).toHaveCount(1);
  await sheet.locator('.words-open').click();

  await sheet.getByRole('button', { name: 'Go to word' }).click();
  await expect(sheet).toBeHidden();
  // The stored position was the first sentence, so scrolling proves the jump.
  await page.waitForFunction(() => {
    const app = document.querySelector('#app');
    const pair = document.querySelector('.pair[data-pair-id="p2"]');
    return !!pair && (app?.scrollTop ?? 0) > 0;
  });
  const geometry = await page.evaluate(() => {
    const app = document.getElementById('app')!;
    const pair = document.querySelector('.pair[data-pair-id="p2"]');
    return {
      scroll: app.scrollTop,
      anchor: app.getBoundingClientRect().top + 8,
      top: pair?.getBoundingClientRect().top ?? -1,
    };
  });
  expect(geometry.scroll).toBeGreaterThan(0);
  // The pair lands just under the bar, which is the pane's own top edge.
  expect(Math.abs(geometry.top - geometry.anchor)).toBeLessThan(2);

  const jumped = page.locator('.pair[data-pair-id="p2"]');
  await expect(jumped.locator('.src')).toContainText('Der Hund bellt laut.');
  await expect(jumped.locator('mark.reader-note')).toHaveCount(2);
});

test('a word saved twice in one deck stays one card', async ({ page }, testInfo) => {
  const fixture = testInfo.outputPath('words-dedupe.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(
    fixture,
    makeWordBookZip('Wortbuch', 'de', [
      ['Das Haus ist alt.', 'The house is old.'],
      // The same headword in a later sentence: one deck, one card.
      ['Im Haus wohnt niemand.', 'Nobody lives in the house.'],
      ['Der Hund bellt laut.', 'The dog barks loudly.'],
    ]),
  );
  await importBook(page, fixture);
  await saveWord(page, '.pair[data-pair-id="p1"] .src', 'Haus');
  await saveWord(page, '.pair[data-pair-id="p2"] .src', 'Haus');
  await saveWord(page, '.pair[data-pair-id="p3"] .src', 'Hund');

  await openWords(page);
  const sheet = page.locator('.words-dialog');
  await expect(sheet.locator('.words-lead')).toHaveText('1 language pair · 2 words');
  await sheet.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  await expect(sheet.locator('.words-row')).toHaveCount(2);

  // The surviving card points at the sentence it was saved from last.
  await sheet.getByRole('searchbox', { name: 'Search saved words' }).fill('Haus');
  await expect(sheet.locator('.words-row')).toHaveCount(1);
  await sheet.locator('.words-open').click();
  await expect(sheet.locator('.words-context')).toContainText('Im Haus wohnt niemand.');
  await expect(sheet.locator('.words-context')).not.toContainText('Das Haus ist alt.');
});

test('a word’s status is the reader’s, and it survives a reload', async ({
  page,
}, testInfo) => {
  const fixture = testInfo.outputPath('words-status.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(
    fixture,
    makeWordBookZip('Statusbuch', 'de', [
      ['Das Haus ist alt.', 'The house is old.'],
      ['Der Hund bellt laut.', 'The dog barks loudly.'],
    ]),
  );
  await importBook(page, fixture);
  await saveWord(page, '.pair[data-pair-id="p1"] .src', 'Haus');
  await saveWord(page, '.pair[data-pair-id="p2"] .src', 'Hund');

  await openWords(page);
  const sheet = page.locator('.words-dialog');
  await sheet.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  await sheet.getByRole('searchbox', { name: 'Search saved words' }).fill('haus');
  await sheet.locator('.words-open').click();

  // The card offers the reader's own three states, never the export's mark.
  const statusRow = sheet.locator('.words-detail-status');
  await expect(statusRow.getByRole('button')).toHaveCount(3);
  await expect(statusRow.getByRole('button', { name: 'Exported' })).toHaveCount(0);
  await expect(statusRow.getByRole('button', { name: 'New' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const heights = await statusRow.evaluate((row) =>
    [...row.querySelectorAll('button')].map(
      (button) => button.getBoundingClientRect().height,
    ),
  );
  for (const height of heights) expect(height).toBeGreaterThanOrEqual(43.5);

  await statusRow.getByRole('button', { name: 'Known' }).click();
  await expect(sheet.locator('.words-status-line')).toHaveText('Marked known ✓');
  await expect(statusRow.getByRole('button', { name: 'Known' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // Back carries the new mark into the list without a reread.
  await sheet.getByRole('button', { name: /German → English/ }).click();
  await expect(sheet.locator('.words-mark[data-status="known"]')).toHaveCount(1);

  await sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Words' }).click();
  await page.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  await expect(page.locator('.words-mark[data-status="known"]')).toHaveCount(1);
  // A status is not an export: the deck still has never been exported.
  await page.locator('.words-open').filter({ hasText: 'Haus' }).click();
  await expect(page.locator('.words-status-line')).toHaveText('');
});

test('a word card edits its base form, part of speech, and gloss', async ({
  page,
}, testInfo) => {
  const fixture = testInfo.outputPath('words-edit.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(
    fixture,
    makeWordBookZip('Editbuch', 'de', [['Das Haus ist alt.', 'The house is old.']]),
  );
  await importBook(page, fixture);
  await saveWord(page, '.pair[data-pair-id="p1"] .src', 'Haus');

  await openWords(page);
  const sheet = page.locator('.words-dialog');
  await sheet.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  await sheet.locator('.words-open').click();

  const toggle = sheet.getByRole('button', { name: /Edit base form and annotation/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const toggleHeight = await toggle.evaluate((el) => el.getBoundingClientRect().height);
  expect(toggleHeight).toBeGreaterThanOrEqual(43.5);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  const base = sheet.getByLabel('Base form');
  const pos = sheet.getByLabel('Part of speech');
  const gloss = sheet.getByLabel('Annotation');
  await expect(base).toHaveValue('Haus');
  await base.fill('Haustür');
  await pos.fill('noun');
  await gloss.fill('front door');
  for (const field of [base, pos, gloss]) {
    const height = await field.evaluate((el) => el.getBoundingClientRect().height);
    expect(height).toBeGreaterThanOrEqual(43.5);
  }
  await sheet.getByRole('button', { name: 'Save changes' }).click();

  // The card re-renders on the saved record.
  await expect(sheet.getByRole('heading', { name: 'Haustür' })).toBeVisible();
  await expect(sheet.locator('.words-detail-line').last()).toHaveText('front door');

  // Back shows the new headword, and it survives a reload.
  await sheet.getByRole('button', { name: /German → English/ }).click();
  await expect(sheet.locator('.words-row')).toContainText('Haustür');
  await expect(sheet.locator('.words-row')).toContainText('front door');
  await sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Words' }).click();
  await page.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  await expect(page.locator('.words-row')).toContainText('Haustür');
});

test('an edited base form may not collide with another card in the deck', async ({
  page,
}, testInfo) => {
  const fixture = testInfo.outputPath('words-edit-collision.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(
    fixture,
    makeWordBookZip('Kollisionsbuch', 'de', [
      ['Das Haus ist alt.', 'The house is old.'],
      ['Der Hund bellt laut.', 'The dog barks loudly.'],
    ]),
  );
  await importBook(page, fixture);
  await saveWord(page, '.pair[data-pair-id="p1"] .src', 'Haus');
  await saveWord(page, '.pair[data-pair-id="p2"] .src', 'Hund');

  await openWords(page);
  const sheet = page.locator('.words-dialog');
  await sheet.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  await sheet.getByRole('searchbox', { name: 'Search saved words' }).fill('hund');
  await sheet.locator('.words-open').click();
  await sheet.getByRole('button', { name: /Edit base form and annotation/ }).click();
  await sheet.getByLabel('Base form').fill('Haus');
  await sheet.getByRole('button', { name: 'Save changes' }).click();

  await expect(sheet.locator('.words-edit-line')).toHaveText(
    '“Haus” is already a card in this deck.',
  );
  // Nothing was written: the card is still `Hund`.
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet.getByRole('heading', { name: 'Hund' })).toBeVisible();
});

test('a deck spanning two books filters by book', async ({ page }, testInfo) => {
  const first = testInfo.outputPath('books-a.epub');
  const second = testInfo.outputPath('books-b.epub');
  await mkdir(dirname(first), { recursive: true });
  await writeFile(
    first,
    makeWordBookZip2('Erstes Buch', 'de', [['Das Haus ist alt.', 'The house is old.']], 'urn:a'),
  );
  await writeFile(
    second,
    makeWordBookZip2('Zweites Buch', 'de', [['Der Hund bellt.', 'The dog barks.']], 'urn:b'),
  );

  await importBook(page, first);
  await saveWord(page, '.pair[data-pair-id="p1"] .src', 'Haus');
  await page.getByRole('button', { name: 'Library' }).click();
  await page.locator('input[type="file"]').setInputFiles(second);
  await expect(page.locator('.pair[data-pair-id="p1"]')).toBeVisible();
  await saveWord(page, '.pair[data-pair-id="p1"] .src', 'Hund');

  await openWords(page);
  const sheet = page.locator('.words-dialog');
  await sheet.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  await expect(sheet.locator('.words-row')).toHaveCount(2);

  const books = sheet.locator('.words-books');
  await expect(books.getByRole('button', { name: /All books/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await books.getByRole('button', { name: /Zweites Buch/ }).click();
  await expect(sheet.locator('.words-row')).toHaveCount(1);
  await expect(sheet.locator('.words-row')).toContainText('Hund');
  await expect(sheet.locator('.words-lead')).toContainText('Zweites Buch');
  await expect(sheet.getByRole('button', { name: 'All 1' })).toBeVisible();

  // Export carries the book filter: one row, and the other book's word stays out.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    sheet.getByRole('button', { name: 'Export 1 word as CSV' }).click(),
  ]);
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('Hund');
  expect(csv).not.toContain('Haus');

  // The filter is sheet state, not stored: a reload opens on All books.
  await sheet.getByRole('button', { name: /All books/ }).click();
  await expect(sheet.locator('.words-row')).toHaveCount(2);
  await page.reload();
  await page.getByRole('button', { name: 'Words' }).click();
  await page.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  await expect(sheet.locator('.words-books')).toHaveCount(1);
  await expect(
    sheet.locator('.words-books').getByRole('button', { name: /All books/ }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.locator('.words-row')).toHaveCount(2);
});

test('a glossary chapter adds its terms to Words once', async ({ page }, testInfo) => {
  const fixture = testInfo.outputPath('glossary-chapter.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(fixture, makeGlossaryChapterZip());

  await page.goto('./');
  await page.locator('input[type="file"]').setInputFiles(fixture);
  await expect(page.locator('.pair[data-pair-id="s1"]')).toBeVisible();

  const add = page.getByRole('button', { name: 'Add 2 to Words' });
  // Prose chapters never offer the batch.
  await expect(add).toHaveCount(0);

  await page.getByRole('button', { name: 'Chapter list' }).click();
  await page.locator('.chapters-dialog').getByRole('button', { name: /Wortschatz/ }).click();
  await expect(page.locator('.glossary-add')).toHaveText('Add 2 to Words');
  const height = await page
    .locator('.glossary-add')
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(height).toBeGreaterThanOrEqual(43.5);

  await page.locator('.glossary-add').click();
  await expect(page.locator('.glossary-add')).toHaveText('Added 2 words ✓');

  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Words' }).click();
  const sheet = page.locator('.words-dialog');
  await sheet.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  await expect(sheet.locator('.words-row')).toHaveCount(2);
  await expect(sheet.locator('.words-row').first()).toContainText('der Leser');
  // A promoted card is the reader's: it starts `New`, not `Exported`.
  await expect(sheet.locator('.words-mark[data-status="new"]')).toHaveCount(2);

  // A second tap skips everything already saved instead of duplicating it.
  await sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('.book-card').getByRole('button', { name: 'Read' }).click();
  // Resume returns to the chapter the reader left, which is the glossary.
  await expect(page.locator('.glossary-add')).toHaveText('Add 2 to Words');
  await page.locator('.glossary-add').click();
  await expect(page.locator('.glossary-add')).toHaveText('All in Words already');
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Words' }).click();
  await page.locator('.words-pair').filter({ hasText: 'German → English' }).click();
  await expect(page.locator('.words-row')).toHaveCount(2);
});

test('a long deck draws one page of rows and grows on request', async ({ page }, testInfo) => {
  const words = Array.from({ length: 70 }, (_, index) => `Wort${index}`);
  const pairs = words.map((word): [string, string] => [`${word} hier.`, `${word} here.`]);
  const fixture = testInfo.outputPath('long-deck.epub');
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(fixture, makeWordBookZip('Long Deck', 'de', pairs));
  await page.goto('/DuoReader/');
  await page.locator('input[type="file"]').setInputFiles(fixture);
  await expect(page.locator('.pair[data-pair-id="p1"]')).toBeVisible();

  // Seed straight into the store: 70 sheet errands would test the sheet, not
  // the list, and this test is about how many rows reach the DOM.
  const bookId = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('duoreader');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const books = await new Promise<{ id: string; title: string }[]>((resolve, reject) => {
      const tx = db.transaction('books', 'readonly');
      const request = tx.objectStore('books').getAll();
      request.onsuccess = () => resolve(request.result as { id: string; title: string }[]);
      request.onerror = () => reject(request.error);
    });
    const book = books[0]!;
    const tx = db.transaction('vocabulary', 'readwrite');
    for (let index = 0; index < 70; index += 1) {
      tx.objectStore('vocabulary').put({
        id: `seed-${index}`,
        bookId: book.id,
        bookTitle: book.title,
        sourceLang: 'de',
        targetLang: 'en',
        chapterLabel: 'Chapter 1',
        pairId: `p${index + 1}`,
        side: 'source',
        start: 0,
        end: 5,
        term: `Wort${index}`,
        surface: `Wort${index}`,
        context: `Wort${index} hier.`,
        translation: `Wort${index} here.`,
        entry: `word ${index}`,
        status: 'new',
        tags: [],
        createdAt: Date.now() + index,
      });
    }
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
    return book.id;
  });
  expect(bookId).toBeTruthy();

  // The seeded records were written behind the app's back; a reload makes it
  // read them the way a returning reader would. The reload lands on the
  // library, so `Words` is opened from there directly - `openWords` starts by
  // leaving the reader, which does not exist on this screen.
  await page.reload();
  await expect(page.locator('.book-card')).toBeVisible();
  await page.getByRole('button', { name: 'Words' }).click();
  const sheet = page.locator('.words-dialog');
  await expect(sheet.getByRole('heading', { name: 'Words' })).toBeVisible();
  await sheet.locator('.words-pair').filter({ hasText: 'German → English' }).click();

  // The first page only: 70 rows would be 70 buttons inside a modal sheet.
  await expect(sheet.locator('.words-row')).toHaveCount(60);
  await expect(sheet.locator('.words-lead').first()).toBeVisible();
  const more = sheet.locator('.words-more');
  await expect(more).toHaveText('Show 10 more · 10 left');
  await more.click();
  await expect(sheet.locator('.words-row')).toHaveCount(70);
  await expect(more).toBeHidden();
});

