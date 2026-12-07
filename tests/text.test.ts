import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { extractSkeleton, pieces } from '../tools/text/extract';
import { readChapter } from '../tools/text/html';
import { detectRefrains, formatRefrains, mergeRefrains, parseRefrains } from '../tools/text/refrains';
import { quoteBalance, quoteSpans } from '../tools/text/quotes';
import { renderDocument } from '../tools/text/render';
import { bindChapter, bindGlossary } from '../tools/text/bind';
import { emitBook } from '../tools/bepub/emit';
import { parseBePubZip } from '../src/reader/parse';
import type { Refrain, Skeleton } from '../tools/text/schema';
import { isClean, validateRows, validateVocabulary } from '../tools/text/validate';
import { parseVocabulary } from '../tools/text/vocabulary';
import { promptText } from '../tools/text/prompt';

function chapter(body: string) {
  return readChapter(`<html><body>${body}</body></html>`);
}

function skeletonOf(body: string, lang = 'en', refrains: Refrain[] = []): Skeleton {
  return {
    ...extractSkeleton(chapter(body).blocks, refrains, { docId: 'test', lang, title: 'Test' }),
    stats: zeroStats(),
  };
}

/** Extract, then answer every unit with `answer(text)` as the target row. */
function roundTrip(
  body: string,
  answer: (text: string, role: string) => string,
  sourceLang = 'en',
  targetLang = 'fr',
  refrains: Refrain[] = [],
) {
  const skeleton = skeletonOf(body, sourceLang, refrains);
  const rows: Record<string, Record<string, string>> = {};
  for (const unit of skeleton.units) {
    rows[String(unit.id)] = { [targetLang]: answer(unit.text, unit.role) };
  }
  return renderDocument({ ...skeleton, stats: zeroStats() }, rows, targetLang);
}

function zeroStats(): Skeleton['stats'] {
  return { blocks: 0, units: 0, words: 0, images: 0, em: 0, strong: 0, unwrapped: {} };
}

describe('quotation scanning', () => {
  it('reads a curly opener closed by a straight quote', () => {
    const text = '“Nah, that’s not an apple tree," says the other.';
    expect(quoteSpans(text, 'en').spans).toEqual([{ start: 0, end: 32 }]);
    expect(quoteSpans(text, 'en').balanced).toBe(true);
  });

  it('does not let an apostrophe end a speech', () => {
    const text = '"It\'s a pear tree! Pears are my favorite!"';
    expect(quoteSpans(text, 'en').spans).toEqual([{ start: 0, end: 42 }]);
  });

  it('reports an unclosed opener instead of guessing', () => {
    expect(quoteSpans('“An unfinished speech.', 'en').balanced).toBe(false);
    expect(quoteBalance('“Still open', 'en')).not.toBe(0);
  });

  it('uses the language table, not English punctuation', () => {
    expect(quoteSpans('« Bonjour ! » dit-il.', 'fr').spans).toEqual([{ start: 0, end: 13 }]);
    expect(quoteSpans('„Hallo!“ sagte er.', 'de').spans).toEqual([{ start: 0, end: 8 }]);
  });

  it('ignores a closing quote that appears before the opener', () => {
    expect(quoteSpans('He said “go”, then left.', 'en').spans).toEqual([{ start: 8, end: 12 }]);
  });
});

describe('sentence and break cuts', () => {
  const flat = (text: string) => ({
    text,
    spans: [],
  });

  it('cuts at sentence ends', () => {
    expect(pieces(flat('One. Two. Three.'), 'en').pieces.map((piece) => piece.text)).toEqual([
      'One.',
      'Two.',
      'Three.',
    ]);
  });

  it('keeps one speech together even across a break', () => {
    const result = pieces(flat('“Not me,\u0001says the dog.”'), 'en');
    expect(result.pieces.map((piece) => piece.text)).toEqual(['“Not me,\u0001says the dog.”']);
    expect(result.mergedBreaks).toBe(1);
  });

  it('records how many breaks follow a unit', () => {
    const result = pieces(flat('First.\u0001\u0001Second.'), 'en');
    expect(result.pieces.map((piece) => [piece.text, piece.breaksAfter])).toEqual([
      ['First.', 2],
      ['Second.', 0],
    ]);
  });
});

describe('unit roles', () => {
  it('marks a whole speech as dialogue and speech plus narration as mixed', () => {
    const skeleton = skeletonOf(
      '<p><em>“Who will help?”</em> asks the hen.</p>' +
        '<p><em>“Not me,”</em> says the dog.</p>',
    );
    expect(skeleton.units.map((unit) => [unit.role, unit.text])).toEqual([
      ['mixed', '“Who will help?” asks the hen.'],
      ['mixed', '“Not me,” says the dog.'],
    ]);
  });

  it('gives a heading the title role', () => {
    const skeleton = skeletonOf('<h1>The Oak Tree</h1><p>It stands.</p>');
    expect(skeleton.units.map((unit) => unit.role)).toEqual(['title', 'narr']);
  });

  it('leaves narration that the author italicized for other reasons as narr', () => {
    const skeleton = skeletonOf('<p>She picks the berries <em>all by herself</em>.</p>');
    expect(skeleton.units[0].role).toBe('narr');
    expect(skeleton.units[0].marks).toEqual([
      { style: 'em', rule: 'manual', text: 'all by herself', start: 22, end: 36 },
    ]);
  });

  it('classifies a quoted unit with no narration outside the quotes as dialogue', () => {
    const skeleton = skeletonOf('<p><em>“Raspberries!”</em></p>');
    expect(skeleton.units[0].role).toBe('dialogue');
  });
});

describe('mark rules', () => {
  it('records a quotation emphasis as a quote rule with offsets', () => {
    const skeleton = skeletonOf('<p><em>“Not me,”</em> says the dog.</p>');
    expect(skeleton.units[0].marks).toEqual([
      { style: 'em', rule: 'quote', text: '“Not me,”', start: 0, end: 9 },
    ]);
  });

  it('prefers a confirmed refrain over a manual mark', () => {
    const refrains: Refrain[] = [
      { id: 'em:all by herself.', style: 'em', source: 'all by herself.', target: {}, confirmed: false },
    ];
    const skeleton = skeletonOf('<p>She does it <em>all by herself.</em></p>', 'en', refrains);
    expect(skeleton.units[0].marks.map((mark) => mark.rule)).toEqual(['refrain']);
    expect(skeleton.warnings).toEqual([]);
  });

  it('counts repeated emphasis in the refrain table', () => {
    const skeleton = skeletonOf(
      '<p>She does it <em>all by herself.</em></p><p>Again, <em>all by herself.</em></p>',
    );
    expect(detectRefrains(skeleton).map((phrase) => [phrase.source, phrase.occurrence])).toEqual([
      ['all by herself.', 2],
    ]);
  });
});

describe('re-applying formatting', () => {
  it('emphasizes the target quotations by position, not by offset', () => {
    const result = roundTrip('<p><em>“Raspberries!”</em> she squeals.</p>', (text) =>
      text.replace('Raspberries!', 'Himbeeren!').replace(/“|”/g, (quote) => (quote === '“' ? '„' : '“')),
      'en',
      'de',
    );
    expect(result.html).toContain('<p><em>„Himbeeren!“</em> she squeals.</p>');
    expect(result.warnings).toEqual([]);
  });

  it('keeps a quotation the source left plain plain', () => {
    const result = roundTrip('<p>He said <em>“go”</em> but “stop” was written.</p>', (text) =>
      text.replace('“go”', '« va »').replace('“stop”', '« stop »'),
      'en',
      'fr',
    );
    expect(result.html).toContain('<em>« va »</em>');
    expect(result.html).not.toContain('<em>« stop »</em>');
  });

  it('puts a confirmed refrain back where the occurrence sits', () => {
    const refrains: Refrain[] = [
      {
        id: 'em:all the way',
        style: 'em',
        source: 'all the way',
        target: { fr: 'tout le long du chemin' },
        confirmed: true,
      },
    ];
    const result = roundTrip(
      '<p>She goes <em>all the way</em> to the pantry, <em>all the way</em> back.</p>',
      (text) => text.replaceAll('all the way', 'tout le long du chemin'),
      'en',
      'fr',
      refrains,
    );
    expect(result.html.match(/<em>tout le long du chemin<\/em>/g)).toHaveLength(2);
  });

  it('reports a refrain with no target wording and leaves it plain', () => {
    const refrains: Refrain[] = [
      { id: 'em:all the way', style: 'em', source: 'all the way', target: {}, confirmed: false },
    ];
    const result = roundTrip(
      '<p>She goes <em>all the way</em> home.</p><p>Again <em>all the way</em>.</p>',
      (text) => text.replace('all the way', 'tout le long'),
      'en',
      'fr',
      refrains,
    );
    expect(result.html).not.toContain('<em>');
    expect(result.warnings.some((warning) => /has no fr wording/.test(warning.message))).toBe(true);
  });

  it('warns when the target lost a quotation the source had', () => {
    const result = roundTrip('<p><em>“Not me,”</em> says the dog.</p>', () => 'Pas moi, dit le chien.');
    expect(result.warnings.some((warning) => /italicized quotation/.test(warning.message))).toBe(true);
    expect(result.html).toContain('<p>Pas moi, dit le chien.</p>');
  });

  it('keeps strong text separate from emphasis', () => {
    const result = roundTrip(
      '<p><strong>Chapter one</strong> and <em>some words</em>.</p>',
      () => 'Chapitre un <strong>strong</strong> is not markup',
      'en',
      'fr',
      [
        {
          id: 'strong:Chapter one',
          style: 'strong',
          source: 'Chapter one',
          target: { fr: 'Chapitre un' },
          confirmed: true,
        },
      ],
    );
    expect(result.html).toContain('<strong>Chapitre un</strong> ');
    expect(result.html).toContain('&lt;strong&gt;strong&lt;/strong&gt; is not markup');
  });
});

describe('blocks and line breaks', () => {
  it('groups sentences into one block and keeps the block type', () => {
    const skeleton = skeletonOf('<h1>Title</h1><p>One. Two.</p>');
    expect(skeleton.blocks).toEqual([
      { id: 0, type: 'h1', units: [0] },
      { id: 1, type: 'p', units: [1, 2] },
    ]);
  });

  it('gives an illustration its own block with no units', () => {
    const skeleton = skeletonOf(
      '<p>Before.</p><div class="w-embed"><svg><image xlink:href="../Images/a.jpg"/></svg></div><p>After.</p>',
    );
    expect(skeleton.blocks.map((block) => block.type)).toEqual(['p', 'image', 'p']);
    expect(skeleton.blocks[1].image?.src).toBe('../Images/a.jpg');
  });

  it('renders a break where the source had one, and not after the last unit', () => {
    const result = roundTrip('<p>Dogs drool.<br />Cats purr.</p>', (text) => text);
    expect(result.html).toContain('<p>Dogs drool.<br />Cats purr.</p>');
  });

  it('leaves a unit without a row out of the markup and reports it', () => {
    const skeleton = skeletonOf('<p>One. Two.</p>');
    const result = renderDocument(
      { ...skeleton, stats: zeroStats() },
      { '0': { fr: 'Un.' } },
      'fr',
    );
    expect(result.html).toContain('<p>Un.</p>');
    expect(result.untranslated).toEqual([1]);
  });

  it('reads XHTML with self-closing head tags and div paragraphs', () => {
    // Both halves are load-bearing: `<title/>` parsed as HTML eats the body,
    // and prose in `<div class="normal">` is not inside a text element.
    const chapter = readChapter(
      '<?xml version="1.0" encoding="utf-8"?>' +
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title/><link href="a.css" rel="stylesheet"/></head>' +
        '<body class="kap"><div class="bild"><img alt="a.jpg" src="images/a.jpg"/></div>' +
        '<div class="normal">Hallo Welt. Zweiter Satz.</div>' +
        '<div class="normal">»Wer da?« fragt er.</div></body></html>',
    );
    expect(chapter.blocks.map((block) => block.type)).toEqual(['image', 'p', 'p']);
    const skeleton = extractSkeleton(chapter.blocks, [], { docId: 'test', lang: 'de', title: 'Test' });
    expect(skeleton.units.map((unit) => unit.text)).toEqual([
      'Hallo Welt.',
      'Zweiter Satz.',
      '»Wer da?« fragt er.',
    ]);
  });
});

describe('phrase table', () => {
  it('round-trips style, source, wording, and flag', () => {
    const refrains: Refrain[] = [
      {
        id: 'em:all by herself.',
        style: 'em',
        source: 'all by herself.',
        target: { de: 'ganz allein.' },
        confirmed: true,
      },
    ];
    const text = formatRefrains(refrains, 'de');
    expect(parseRefrains(text, 'de')).toEqual(refrains);
  });

  it('keeps a loaded wording and flag, and drops a phrase the source lost', () => {
    const detected: Refrain[] = [
      { id: 'em:all the way', style: 'em', source: 'all the way', target: {}, confirmed: false },
    ];
    const loaded: Refrain[] = [
      {
        id: 'em:all the way',
        style: 'em',
        source: 'all the way',
        target: { de: 'den ganzen Weg' },
        confirmed: true,
      },
      { id: 'em:gone', style: 'em', source: 'gone', target: { de: 'weg' }, confirmed: true },
    ];
    expect(mergeRefrains(detected, loaded)).toEqual([loaded[0]]);
  });
});

describe('row validation', () => {
  it('rejects markup, line breaks, and unknown rows', () => {
    const skeleton = skeletonOf('<p>One. Two.</p>');
    const summary = validateRows(
      { ...skeleton, stats: zeroStats() },
      { 0: { fr: '<em>Un</em>' }, 1: { fr: 'Deux\nlignes' }, 9: { fr: 'Neuf' } },
      'fr',
    );
    expect(isClean(summary)).toBe(false);
    expect(summary.issues.map((issue) => issue.message)).toEqual([
      'row 9 is not a unit of this skeleton',
      'the translation contains markup',
      'the translation spans more than one line',
    ]);
  });

  it('flags an unbalanced target quotation', () => {
    const skeleton = skeletonOf('<p><em>“Raspberries!”</em> she squeals.</p>');
    const summary = validateRows(
      { ...skeleton, stats: zeroStats() },
      { 0: { fr: '« Himbeeren !' } },
      'fr',
    );
    expect(summary.issues.some((issue) => /unbalanced quotation/.test(issue.message))).toBe(true);
  });

  it('accepts a complete, clean translation', () => {
    const skeleton = skeletonOf('<p><em>“Raspberries!”</em> she squeals.</p>');
    const summary = validateRows(
      { ...skeleton, stats: zeroStats() },
      { 0: { fr: '« Himbeeren ! » crie-t-elle.' } },
      'fr',
    );
    expect(isClean(summary)).toBe(true);
    expect(summary.untranslated).toBe(0);
  });

  it('requires a wording for a confirmed refrain', () => {
    const skeleton = skeletonOf('<p>She tries <em>again and again</em>.</p>');
    const summary = validateRows(
      {
        ...skeleton,
        stats: zeroStats(),
        refrains: [
          { id: 'em:again and again', style: 'em', source: 'again and again', target: {}, confirmed: true },
        ],
      },
      { 0: { fr: 'Elle essaie encore et encore.' } },
      'fr',
    );
    expect(summary.issues.some((issue) => /confirmed but has no fr/.test(issue.message))).toBe(true);
  });
});

describe('BePub binding', () => {
  it('turns translated rows into an importable typed archive with runs', () => {
    const body =
      '<p>She picks the berries <em>all by herself</em>.</p>' +
      '<p><em>“Not me,”</em> says the dog.</p>' +
      '<div class="w-embed"><svg><image xlink:href="../Images/a.png"/></svg></div>';
    const raw = chapter(body);
    const skeleton = extractSkeleton(raw.blocks, [], {
      docId: 'test',
      lang: 'en',
      title: 'Test',
    });
    const bound = bindChapter(
      { 'OEBPS/Images/a.png': new Uint8Array([1, 2, 3]) },
      { ...skeleton, stats: zeroStats() },
      { 0: { fr: 'Elle cueille les baies tout le long du chemin.' }, 1: { fr: '« Pas moi », dit le chien.' } },
      { targetLang: 'fr', chapter: { href: 'OEBPS/Text/c1.xhtml', title: 'Test' }, chapterTitle: 'Test' },
    );
    const result = emitBook({
      title: 'Test',
      author: 'Unknown',
      sourceLang: 'en',
      targetLang: 'fr',
      identifier: 'urn:duoreader:text:test',
      chapters: [bound.chapter],
      images: bound.images,
      createdAt: '2026-01-01T00:00:00+00:00',
    });

    const book = parseBePubZip(result.archive, 'test.zip');
    expect(book.title).toBe('Test');
    expect(book.sourceLang).toBe('en');
    expect(book.targetLang).toBe('fr');
    expect(Object.keys(book.images)).toHaveLength(1);

    const pairs = book.chapters.flatMap((entry) =>
      entry.blocks.flatMap((block) => (block.type === 'pairs' ? block.pairs : [])),
    );
    expect(pairs).toHaveLength(2);
    expect(pairs[1].targetRuns?.some((run) => run.style === 'em' && run.text === '« Pas moi »')).toBe(true);
    expect(pairs[0].targetRuns).toBeUndefined();
  });

  it('repoints an inline image and reports a missing one', () => {
    const raw = chapter('<p>Before.<img src="../Images/here.png" alt="x"/>After.</p>');
    const skeleton = extractSkeleton(raw.blocks, [], { docId: 't', lang: 'en', title: 'T' });
    const bound = bindChapter(
      { 'OEBPS/Images/here.png': new Uint8Array([9]) },
      { ...skeleton, stats: zeroStats() },
      Object.fromEntries(skeleton.units.map((unit) => [String(unit.id), { fr: unit.text }])),
      { targetLang: 'fr', chapter: { href: 'OEBPS/Text/c1.xhtml', title: 'T' }, chapterTitle: 'T' },
    );
    expect(bound.images.map((image) => image.href)).toEqual(['images/here.png']);
    expect(bound.missingImages).toEqual([]);
    expect(bound.chapter.blocks.some((block) => block.type === 'image' && block.src === 'images/here.png')).toBe(true);
  });
});

describe('vocabulary', () => {
  it('parses JSONL and a bare array, and names the bad line', () => {
    const entries = parseVocabulary(
      '{"source":"the hen","target":"die Henne"}\n\n{"source":"the fox","target":"der Fuchs","note":"die Füchse"}\n',
    );
    expect(entries).toEqual([
      { source: 'the hen', target: 'die Henne' },
      { source: 'the fox', target: 'der Fuchs', note: 'die Füchse' },
    ]);
    expect(parseVocabulary('[{"source":"a","target":"b"}]')).toEqual([{ source: 'a', target: 'b' }]);
    expect(() => parseVocabulary('{"source":"a","target":"b"}\n{"source":"c"}')).toThrow(/line 2/);
  });

  it('rejects a duplicate headword and reports a term the chapter never says', () => {
    const skeleton = skeletonOf('<p>The hen sees a fox.</p>');
    const issues = validateVocabulary(skeleton, [
      { source: 'hen', target: 'Henne' },
      { source: 'Hen', target: 'Huhn' },
      { source: 'the raspberry', target: 'die Himbeere' },
    ]);
    expect(issues.filter((issue) => issue.level === 'error')).toHaveLength(1);
    expect(issues[0].message).toMatch(/repeats the source term/);
    expect(issues.some((issue) => issue.level === 'warning' && /citation form/.test(issue.message))).toBe(true);
  });

  it('accepts an article-bearing or inflected citation form', () => {
    const skeleton = skeletonOf('<p>She looks for worms. She pecks the ground.</p>');
    const issues = validateVocabulary(skeleton, [
      { source: 'a worm', target: 'der Wurm' },
      { source: 'to peck', target: 'picken' },
    ]);
    expect(issues).toEqual([]);
  });

  it('becomes a glossary chapter with the note after the target term', () => {
    const skeleton = skeletonOf('<p>The hen sees a fox.</p>');
    const glossary = bindGlossary(skeleton, [{ source: 'the fox', target: 'der Fuchs', note: 'die Füchse' }], 'de');
    expect(glossary?.href).toBe('glossary.xhtml');
    expect(glossary?.label).toBe('Vocabulary · Wortschatz');
    const entry = glossary?.blocks.find((block) => block.type === 'pairs' && block.className === 'glossary-entry');
    expect(entry?.type === 'pairs' ? entry.pairs[0] : undefined).toEqual({
      source: 'the fox',
      target: 'der Fuchs (die Füchse)',
    });
  });

  it('survives the archive and reads back as a second chapter', () => {
    const skeleton = skeletonOf('<p>The hen sees a fox.</p>');
    const bound = bindChapter(
      {},
      skeleton,
      { 0: { de: 'Die Henne sieht einen Fuchs.' } },
      { targetLang: 'de', chapter: { href: 'OEBPS/Text/c1.xhtml', title: 'Test' }, chapterTitle: 'Test' },
    );
    const glossary = bindGlossary(skeleton, [{ source: 'the hen', target: 'die Henne' }], 'de');
    const result = emitBook({
      title: 'Test',
      author: 'Unknown',
      sourceLang: 'en',
      targetLang: 'de',
      identifier: 'urn:duoreader:text:test',
      chapters: glossary ? [bound.chapter, glossary] : [bound.chapter],
      images: [],
      createdAt: '2026-01-01T00:00:00+00:00',
    });
    const book = parseBePubZip(result.archive, 'test.zip');
    expect(book.chapters.map((entry) => entry.label)).toEqual(['Test', 'Vocabulary · Wortschatz']);
    const last = book.chapters[1].blocks.at(-1);
    expect(last?.type === 'pairs' ? last.pairs[0] : undefined).toMatchObject({
      source: 'the hen',
      target: 'die Henne',
    });
  });
});

describe('translator prompt', () => {
  it('names the two files, states no counts, and appends the brief', () => {
    const skeleton = skeletonOf('<p>The hen sees a fox.</p>');
    const prompt = promptText(skeleton, 'de', '### German brief\n\nKeep it short.\n');
    expect(prompt).toContain('`translations.jsonl` is the input');
    expect(prompt).toContain('`rows.jsonl` — one line per input row');
    expect(prompt).toContain('Start each file with a line that is exactly its name');
    expect(prompt).toContain('`vocabulary.jsonl`');
    expect(prompt).toContain('`refrains.jsonl` — already written');
    expect(prompt).not.toMatch(/\b\d+\s+rows\b/);
    expect(prompt).toContain('silently verify');
    expect(prompt.trimEnd().endsWith('Keep it short.')).toBe(true);
    expect(promptText(skeleton, 'de')).not.toContain('## Language brief');
  });
});

describe('text CLI', () => {
  it('applies a pasted return and finds rows beside the skeleton', () => {
    const dir = mkdtempSync(join(tmpdir(), 'duoreader-text-'));
    try {
      writeFileSync(join(dir, 'skeleton.json'), JSON.stringify(skeletonOf('<h1>Hello</h1><p>World.</p>')));
      // One paste: an explicit rows header, then the glossary section. The
      // rows argument is omitted, as `TEXT.md` shows, and `--target` must not
      // be mistaken for a path.
      writeFileSync(
        join(dir, 'rows.jsonl'),
        [
          'rows.jsonl',
          '{"id":0,"de":"Hallo"}',
          '{"id":1,"de":"Welt."}',
          'vocabulary.jsonl',
          '{"source":"world","target":"Welt"}',
        ].join('\n'),
      );
      execFileSync(process.execPath, ['tools/text/cli.ts', 'apply', dir, '--target', 'de'], {
        cwd: process.cwd(),
        stdio: 'pipe',
      });
      const xhtml = readFileSync(join(dir, 'chapter.xhtml'), 'utf8');
      expect(xhtml).toContain('Hallo');
      expect(xhtml).toContain('Welt.');
      expect(readFileSync(join(dir, 'apply-report.md'), 'utf8')).toContain('world → Welt');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
