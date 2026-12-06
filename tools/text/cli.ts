/**
 * `npm run text -- extract <epub> <chapter> <out-dir> [--source <code>] [--target <code>] [--refrains <file>]`
 * `npm run text -- apply <out-dir> <rows> [--target <code>]`
 * `npm run text -- build <out-dir> <rows> [--target <code>]`
 *
 * Three deterministic steps around a translator that only ever sees plain text:
 *
 *  - `extract` writes `skeleton.json` (blocks, units, emphasis metadata, refrain
 *    table), a line-aligned `translations.jsonl`, the `prompt.md` contract, and
 *    empty `refrains.jsonl` and `vocabulary.jsonl` files to fill.
 *  - `apply` reads the translated rows, re-applies emphasis from the
 *    translation's own punctuation and the confirmed refrains, writes
 *    `chapter.xhtml`, and reports every unit that stayed plain or untranslated.
 *  - `build` does the same and emits an importable BePub ZIP through
 *    `emitBook`, with the glossary as a second chapter and the source edition's
 *    images copied in.
 *
 * The chapter argument is the NCX title (or an href substring), the same
 * matcher `epub-images` uses.
 */
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { unzipSync } from 'fflate';

import { emitBook } from '../bepub/emit.ts';
import { bindChapter, bindGlossary } from './bind.ts';
import { extractSkeleton } from './extract.ts';
import { promptText } from './prompt.ts';
import { formatVocabulary, parseVocabulary } from './vocabulary.ts';
import { chapterSource } from './epub.ts';
import { readChapter } from './html.ts';
import { detectRefrains, mergeRefrains, parseRefrains, writeRefrains } from './refrains.ts';
import { renderDocument, type RenderResult } from './render.ts';
import { formatSummary, isClean, validateRows, validateVocabulary, type ValidationSummary } from './validate.ts';
import type { Rows, Skeleton, Vocabulary } from './schema.ts';

function usage(): string {
  return (
    'Usage: npm run text -- extract <epub> <chapter> <out-dir> ' +
    '[--source <code>] [--target <code>] [--refrains <file>] [--brief <file>]\n' +
    '       npm run text -- apply <out-dir> <rows> [--target <code>] [--vocabulary <file>] [--refrains <file>]\n' +
    '       npm run text -- build <out-dir> <rows> [--target <code>] [--vocabulary <file>]\n' +
    '         [--title <text>] [--author <name>] [--out <zip>] [--refrains <file>]\n' +
    '         [--glossary-source-title <text>] [--glossary-target-title <text>]'
  );
}

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

/**
 * The label the chapter is known by: its NCX title, slugged. The file stem is
 * `0000_The_Little_Red_Hen_` in the wild — readable in a URL, unreadable in a
 * filename or an archive id.
 */
function fileStem(href: string): string {
  const base = href.split('/').pop() ?? href;
  return base.replace(/\.[^.]+$/, '').replace(/^[0-9]+_/, '');
}

function docId(title: string, href: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fileStem(href) || 'chapter';
}

/** `refrains.jsonl` beside the skeleton; `--refrains` overrides the path. */
function refrainsFile(outDir: string, args: string[]): string {
  return flag(args, 'refrains') ?? `${outDir}/refrains.jsonl`;
}

/** `vocabulary.jsonl` beside the skeleton; `--vocabulary` overrides the path. */
function vocabularyFile(outDir: string, args: string[]): string {
  return flag(args, 'vocabulary') ?? `${outDir}/vocabulary.jsonl`;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** A missing file is an empty glossary; `extract` leaves one behind. */
async function loadVocabulary(path: string): Promise<Vocabulary> {
  if (!(await exists(path))) return [];
  return parseVocabulary(await readFile(path, 'utf8'));
}

async function extractCommand(args: string[]): Promise<void> {
  const [epub, chapter, outDir] = args;
  if (!epub || !chapter || !outDir) {
    console.error(usage());
    process.exitCode = 1;
    return;
  }
  const files = unzipSync(new Uint8Array(await readFile(epub)));
  const source = chapterSource(files, chapter, flag(args, 'source') ?? 'en');
  const target = flag(args, 'target') ?? 'xx';
  const raw = readChapter(source.html);

  const first = extractSkeleton(raw.blocks, [], {
    docId: docId(source.title, source.href),
    lang: source.lang,
    title: source.title,
  });
  const refrainsPath = refrainsFile(outDir, args);
  const loaded = (await exists(refrainsPath))
    ? parseRefrains(await readFile(refrainsPath, 'utf8'), target)
    : [];
  const repeated = detectRefrains(first);
  const refrains = mergeRefrains(repeated, loaded);
  const second = extractSkeleton(raw.blocks, refrains, {
    docId: first.doc_id,
    lang: source.lang,
    title: source.title,
  });

  // A loaded refrain is confirmed only if it is still emphasized in the source.
  const live = new Set(repeated.map((phrase) => phrase.id));
  const skeleton: Skeleton = {
    ...second,
    source: { epub, href: source.href },
    refrains: refrains.filter((phrase) => live.has(phrase.id)),
    warnings: [...second.warnings, ...raw.warnings],
    stats: {
      blocks: second.blocks.length,
      units: second.units.length,
      words: second.units.reduce(
        (total, unit) => total + unit.text.split(/\s+/).filter(Boolean).length,
        0,
      ),
      images: second.blocks.filter((block) => block.type === 'image').length,
      em: 0,
      strong: 0,
      unwrapped: raw.unwrapped,
    },
  };
  for (const unit of skeleton.units) {
    for (const mark of unit.marks) {
      if (mark.style === 'em') skeleton.stats.em += 1;
      else skeleton.stats.strong += 1;
    }
  }

  await mkdir(outDir, { recursive: true });
  await writeFile(`${outDir}/skeleton.json`, `${JSON.stringify(skeleton, null, 2)}\n`, 'utf8');
  await writeFile(
    `${outDir}/translations.jsonl`,
    `${skeleton.units
      .map((unit) => JSON.stringify({ id: unit.id, role: unit.role, text: unit.text }))
      .join('\n')}\n`,
    'utf8',
  );
  const briefPath = flag(args, 'brief');
  const brief = briefPath ? await readFile(briefPath, 'utf8') : '';
  await writeFile(`${outDir}/prompt.md`, promptText(skeleton, target, brief), 'utf8');
  await writeRefrains(refrainsPath, skeleton.refrains, target);
  // Keep a translator's glossary when extract is re-run for refrains; only
  // seed an empty file when none exists.
  const vocabularyPath = vocabularyFile(outDir, args);
  if (!(await exists(vocabularyPath))) {
    await writeFile(vocabularyPath, formatVocabulary([]), 'utf8');
  }

  console.error(`Chapter: ${source.title} — ${source.href}`);
  console.error(
    `${skeleton.stats.units} units · ${skeleton.stats.words} words · ${skeleton.stats.em} em · ` +
      `${skeleton.stats.strong} strong · ${skeleton.stats.images} images · ` +
      `${skeleton.refrains.length} refrain(s) · ${skeleton.warnings.length} warning(s)`,
  );
  for (const warning of skeleton.warnings.slice(0, 8)) console.error(`  ! ${warning}`);
  if (skeleton.warnings.length > 8) console.error(`  … ${skeleton.warnings.length - 8} more`);
}

export interface RowsFile {
  rows: Rows;
  /** Ids that appeared more than once; the last value wins in `rows`. */
  duplicates: string[];
}

/** Accepts `{ "<id>": { "<lang>": "…" } }` and the jsonl a translator returns. */
function parseRows(source: string, target: string): RowsFile {
  const rows: Rows = {};
  const duplicates: string[] = [];
  const put = (id: string, text: string): void => {
    if (rows[id]) duplicates.push(id);
    rows[id] = { [target]: text };
  };
  const trimmed = source.trim();
  if (trimmed.startsWith('{') && !/\n\s*\{/.test(trimmed)) {
    const parsed = JSON.parse(trimmed) as Record<string, Record<string, string>>;
    for (const [id, values] of Object.entries(parsed)) {
      if (typeof values[target] === 'string') put(id, values[target]);
    }
    return { rows, duplicates };
  }
  for (const line of trimmed.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as Record<string, unknown>;
    const id = String(row.id ?? '');
    const text = row[target] ?? row.text;
    if (id && typeof text === 'string') put(id, text);
  }
  return { rows, duplicates };
}

async function applyCommand(args: string[]): Promise<void> {
  const [outDir, rowsPath] = args;
  if (!outDir || !rowsPath) {
    console.error(usage());
    process.exitCode = 1;
    return;
  }
  const skeleton = JSON.parse(await readFile(`${outDir}/skeleton.json`, 'utf8')) as Skeleton;
  const target = flag(args, 'target') ?? 'xx';
  const parsed = parseRows(await readFile(rowsPath, 'utf8'), target);
  for (const id of parsed.duplicates) {
    console.error(`row ${id} appears more than once; the last value wins`);
  }
  const rows = parsed.rows;
  const vocabulary = await loadVocabulary(vocabularyFile(outDir, args));
  const refrainsPath = refrainsFile(outDir, args);
  const loadedRefrains = (await exists(refrainsPath))
    ? parseRefrains(await readFile(refrainsPath, 'utf8'), target)
    : [];
  const refrains = loadedRefrains.length > 0 ? mergeRefrains(skeleton.refrains, loadedRefrains) : skeleton.refrains;
  const edition = refrains === skeleton.refrains ? skeleton : { ...skeleton, refrains };
  const summary = validateRows(edition, rows, target);
  summary.vocabulary = vocabulary.length;
  summary.issues.push(...validateVocabulary(edition, vocabulary));
  if (!isClean(summary)) {
    console.error('The rows have errors; nothing was written.\n');
    console.error(formatSummary(summary));
    if (!args.includes('--force')) {
      process.exitCode = 1;
      return;
    }
    console.error('\n--force is set: rendering anyway.');
  } else if (summary.issues.length > 0) {
    console.error(formatSummary(summary));
  }
  const result = renderDocument(edition, rows, target);
  await writeFile(`${outDir}/chapter.xhtml`, result.html, 'utf8');
  await writeFile(`${outDir}/apply-report.md`, applyReport(skeleton, result, target, summary, vocabulary), 'utf8');
  console.error(
    `chapter.xhtml · ${result.untranslated.length}/${skeleton.units.length} untranslated · ` +
      `${result.warnings.length} formatting warning(s) · see apply-report.md`,
  );
}

async function buildCommand(args: string[]): Promise<void> {
  const [outDir, rowsPath] = args;
  if (!outDir || !rowsPath) {
    console.error(usage());
    process.exitCode = 1;
    return;
  }
  const skeleton = JSON.parse(await readFile(`${outDir}/skeleton.json`, 'utf8')) as Skeleton;
  const target = flag(args, 'target') ?? 'xx';
  const parsed = parseRows(await readFile(rowsPath, 'utf8'), target);
  for (const id of parsed.duplicates) {
    console.error(`row ${id} appears more than once; the last value wins`);
  }
  const rows = parsed.rows;
  const vocabulary = await loadVocabulary(vocabularyFile(outDir, args));
  // A refrains table passed here lets a human confirm a refrain without
  // re-extracting; validation and binding must see the same merged table.
  const refrainsPath = refrainsFile(outDir, args);
  const loadedRefrains = (await exists(refrainsPath))
    ? parseRefrains(await readFile(refrainsPath, 'utf8'), target)
    : [];
  const refrains = loadedRefrains.length > 0 ? mergeRefrains(skeleton.refrains, loadedRefrains) : skeleton.refrains;
  const edition = refrains === skeleton.refrains ? skeleton : { ...skeleton, refrains };
  const summary = validateRows(edition, rows, target);
  summary.vocabulary = vocabulary.length;
  summary.issues.push(...validateVocabulary(edition, vocabulary));
  if (!isClean(summary)) {
    console.error('The rows have errors; nothing was built.\n');
    console.error(formatSummary(summary));
    if (!args.includes('--force')) {
      process.exitCode = 1;
      return;
    }
    console.error('\n--force is set: building anyway.');
  } else if (summary.issues.length > 0) {
    console.error(formatSummary(summary));
  }

  const provenance = skeleton.source ?? {
    epub: flag(args, 'epub') ?? '',
    href: '',
  };
  if (!provenance.epub) {
    throw new Error(
      'The skeleton has no source EPUB. Re-run extract, or pass --epub <file> --href <chapter path>.',
    );
  }
  const files = unzipSync(new Uint8Array(await readFile(provenance.epub)));
  const chapterHref = provenance.href || (flag(args, 'href') ?? '');
  // The chapter sheet should read in the edition's language: the NCX title is
  // the source one, and the translated title is just another row.
  const titleUnit = skeleton.units.find((unit) => unit.role === 'title');
  const chapterTitle = (titleUnit && rows[String(titleUnit.id)]?.[target]?.trim()) || skeleton.title;
  const bound = bindChapter(
    files,
    edition,
    rows,
    { targetLang: target, chapter: { href: chapterHref, title: chapterTitle }, chapterTitle },
  );

  const title = flag(args, 'title') ?? skeleton.title;
  const glossary = bindGlossary(skeleton, vocabulary, target, {
    title: {
      source: flag(args, 'glossary-source-title') ?? '',
      target: flag(args, 'glossary-target-title') ?? '',
    },
  });
  const chapters = glossary ? [bound.chapter, glossary] : [bound.chapter];
  const result = emitBook({
    title,
    author: flag(args, 'author') ?? 'Unknown',
    sourceLang: skeleton.source_lang,
    targetLang: target,
    identifier: `urn:duoreader:text:${skeleton.doc_id}`,
    chapters,
    images: bound.images,
    createdAt: '2026-01-01T00:00:00+00:00',
    pipelineVersion: 'duoreader-text-1',
    schemaVersion: 1,
  });

  const booksDir = `${outDir}/../../books`;
  const path = flag(args, 'out') ?? `${booksDir}/${skeleton.doc_id}-${target}.zip`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, result.archive);
  const report = [
    applyReport(skeleton, { html: '', warnings: bound.warnings, untranslated: [] }, target, summary, vocabulary),
    '## Build',
    '',
    `Chapter: ${bound.chapter.href} · ${bound.chapter.blocks.length} block(s)`,
    `Pairs: ${result.stats.pairs}`,
    `Images: ${result.stats.images}${bound.missingImages.length > 0 ? ` · ${bound.missingImages.length} missing` : ''}`,
    `Vocabulary: ${vocabulary.length} term(s)${glossary ? ` · ${glossary.href}` : ''}`,
    `book.id: ${result.bookId}`,
    `Archive: ${path}`,
    bound.missingImages.length > 0 ? `\nMissing images:\n${bound.missingImages.map((src) => `- ${src}`).join('\n')}\n` : '',
  ].join('\n');
  await writeFile(`${outDir}/apply-report.md`, report, 'utf8');
  console.error(
    `${path} · ${result.bookId} · ${result.stats.pairs} pairs · ${result.stats.images} image(s) · ` +
      `${bound.missingImages.length} missing` +
      (bound.warnings.length > 0 ? ` · ${bound.warnings.length} formatting warning(s)` : ''),
  );
  if (bound.missingImages.length > 0) {
    for (const src of bound.missingImages) console.error(`  ! missing image ${src}`);
  }
}

function applyReport(
  skeleton: Skeleton,
  result: RenderResult,
  target: string,
  summary: ValidationSummary,
  vocabulary: Vocabulary = [],
): string {
  const lines = [
    `# Apply report: ${skeleton.title}`,
    '',
    `Target language: ${target}`,
    `Units: ${skeleton.units.length}`,
    `Untranslated: ${result.untranslated.length}`,
    `Warnings: ${result.warnings.length}`,
    '',
  ];
  const errors = summary.issues.filter((issue) => issue.level === 'error');
  if (errors.length > 0) {
    lines.push('## Errors (--force was used)', '', ...errors.map((issue) => `- ${issue.unit === undefined ? '' : `unit ${issue.unit}: `}${issue.message}`), '');
  }
  if (vocabulary.length > 0) {
    lines.push(
      '## Vocabulary',
      '',
      ...vocabulary.map((entry) => `- ${entry.source} → ${entry.target}${entry.note ? ` (${entry.note})` : ''}`),
      '',
    );
  }
  const notes = summary.issues.filter((issue) => issue.level === 'warning' && issue.unit === undefined);
  if (notes.length > 0) {
    lines.push('## Notes', '', ...notes.map((issue) => `- ${issue.message}`), '');
  }
  if (result.untranslated.length > 0) {
    lines.push('## Untranslated units', '', ...result.untranslated.map((id) => `- ${id}`), '');
  }
  if (result.warnings.length > 0) {
    lines.push('## Warnings', '');
    const grouped = new Map<string, number[]>();
    for (const warning of result.warnings) {
      const key = warning.message;
      const list = grouped.get(key) ?? [];
      list.push(warning.unit);
      grouped.set(key, list);
    }
    for (const [key, ids] of grouped) {
      const shown = ids.slice(0, 8).join(', ');
      lines.push(`- ${ids.length}× ${key} (units ${shown}${ids.length > 8 ? ', …' : ''})`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'extract') await extractCommand(rest);
  else if (command === 'apply') await applyCommand(rest);
  else if (command === 'build') await buildCommand(rest);
  else {
    console.error(usage());
    process.exitCode = 1;
  }
}

void main();
