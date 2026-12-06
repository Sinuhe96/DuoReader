import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { alignDocs } from './align.ts';
import { readEpub } from './adapters/epub.ts';
import { readPdf, type PdfOptions } from './adapters/pdf.ts';
import { applyDecisions, writeReviewJson, type DecisionsFile } from './decisions.ts';
import { buildAligned } from './emit.ts';
import type { Doc } from './model.ts';
import { writeReview } from './review.ts';

interface EpubSlice {
  lang?: string;
  skip_until?: string;
  start_chapter?: number;
  replacements?: Record<string, string>;
  titles?: string[];
  max_chapters?: number;
  /** `paired` (two paragraphs per container) or `alternate` (consecutive). */
  layout?: 'flow' | 'paired' | 'alternate';
  /** Which side to keep when one EPUB holds both editions. */
  side?: 'source' | 'target';
  /** Restrict paired extraction to these containers. */
  pair_selector?: string;
  /** Read only these elements as paragraphs. */
  selector?: string;
  /** Drop navigation paragraphs that consist of a link and nothing else. */
  skip_link_only?: boolean;
}

interface CaseSource extends EpubSlice {
  kind: 'pdf-ocr' | 'pdf' | 'epub';
  path: string;
  scale?: number;
  page_starts?: number[];
}

interface CaseTarget extends EpubSlice {
  kind: 'epub';
  path: string;
}

interface CaseFile {
  id: string;
  title: string;
  author: string;
  source_lang: string;
  target_lang: string;
  source: CaseSource;
  target: CaseTarget;
}

function epubOptions(
  slice: EpubSlice,
  fallbackLang: string,
): Parameters<typeof readEpub>[1] {
  return {
    lang: slice.lang ?? fallbackLang,
    startChapter: slice.start_chapter,
    skipUntil: slice.skip_until,
    maxChapters: slice.max_chapters,
    replacements: slice.replacements,
    layout: slice.layout,
    side: slice.side,
    pairSelector: slice.pair_selector,
    selector: slice.selector,
    skipLinkOnly: slice.skip_link_only,
  };
}

function applyTitles(doc: Doc, titles?: string[]): void {
  if (!titles) return;
  doc.chapters.forEach((chapter, index) => {
    const title = titles[index];
    if (title) chapter.label = title;
  });
}

async function extract(source: CaseSource, workDir: string, forceOcr: boolean): Promise<Doc> {
  const path = resolve(source.path);
  if (source.kind === 'epub') {
    return readEpub(path, epubOptions(source, 'vi'));
  }
  const options: PdfOptions = {
    lang: source.lang ?? 'en',
    workDir,
    scale: source.scale,
    pageStarts: source.page_starts,
    titles: source.titles,
    replacements: source.replacements,
    maxChapters: source.max_chapters,
    forceOcr,
  };
  return readPdf(path, options);
}

async function main(): Promise<void> {
  const casePath = resolve(process.argv[2] ?? 'out/align/seagull/case.json');
  const forceOcr = process.argv.includes('--force-ocr');
  const decisionsIndex = process.argv.indexOf('--decisions');
  const explicitDecisions =
    decisionsIndex >= 0 ? process.argv[decisionsIndex + 1] : undefined;
  if (decisionsIndex >= 0 && !explicitDecisions) {
    throw new Error('--decisions requires a path.');
  }
  const outDir = dirname(casePath);
  const raw = JSON.parse(await readFile(casePath, 'utf8')) as CaseFile;

  const source = await extract(raw.source, outDir, forceOcr);
  applyTitles(source, raw.source.titles);
  const target = await readEpub(
    resolve(raw.target.path),
    epubOptions(raw.target, raw.target_lang),
  );
  applyTitles(target, raw.target.titles);

  const alignment = alignDocs(raw.id, raw.title, raw.author, source, target);
  const decisionsPath = explicitDecisions
    ? resolve(explicitDecisions)
    : join(outDir, 'decisions.json');
  if (explicitDecisions || existsSync(decisionsPath)) {
    const decisions = JSON.parse(
      await readFile(decisionsPath, 'utf8'),
    ) as DecisionsFile;
    const applied = applyDecisions(alignment, decisions);
    console.log(`Applied ${applied} decision(s) from ${decisionsPath}.`);
  }
  await mkdir(outDir, { recursive: true });
  await writeFile(
    `${outDir}/alignment.json`,
    `${JSON.stringify(alignment, null, 2)}\n`,
  );
  await writeReview(alignment, outDir);
  await writeReviewJson(alignment, outDir);
  const built = await buildAligned(alignment, outDir);

  console.log(
    `${alignment.title} · ${alignment.stats.pairs} pairs · ` +
      `${alignment.stats.flagged} flagged · ${alignment.stats.gaps} gaps · ` +
      `${alignment.stats.merges} merges`,
  );
  console.log(
    `${source.chapters.length} source chapters · ${target.chapters.length} target chapters · ` +
      `${alignment.stats.paragraphs} aligned paragraphs`,
  );
  console.log(`${built.bookId} · ${built.path}`);
  console.log(`${outDir}/alignment.json · ${outDir}/review.html`);
  console.log(`${outDir}/review.json · ${outDir}/review-prompt.md`);
}

await main();
