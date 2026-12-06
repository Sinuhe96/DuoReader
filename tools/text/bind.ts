/**
 * Binds a translated chapter to the BePub format.
 *
 * The skeleton is edition data; this module is the only place it meets the
 * archive contract. It maps blocks to emitter blocks, units to pairs, and
 * re-applied formatting to inline runs, then hands the whole thing to
 * `emitBook`, so pair ids, offsets, the OPF/NCX, the manifest, and `book.id`
 * stay the emitter's job (`DATA-FORMAT.md`).
 *
 * Images are copied from the source EPUB: their hrefs are the ones the
 * skeleton recorded, resolved against the chapter document and repointed to
 * `images/<name>` inside the package.
 */
import { basename, posix } from 'node:path';
import type { Unzipped } from 'fflate';

import type { EmitBlock, EmitChapter, EmitImageFile, EmitRun } from '../bepub/emit.ts';
import { file, type ChapterRef } from '../bepub/epub-images.ts';
import { vocabularyName } from '../bepub/emit.ts';
import { renderBlockRuns, runsFromMask, type RenderWarning, type StyleMask } from './render.ts';
import type { Block, Skeleton, Unit, Vocabulary } from './schema.ts';

const MEDIA_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

/** `../Images/a.jpg` relative to `OEBPS/Text/x.xhtml` → `OEBPS/Images/a.jpg`. */
function archivePath(fromHref: string, src: string): string {
  const clean = decodeURIComponent(src.split('#')[0].split('?')[0]);
  return posix
    .normalize(posix.join(posix.dirname(fromHref), clean))
    .replace(/^\/+/, '');
}

/**
 * Reads the images a skeleton references. A missing file is reported, not
 * fatal: a translated text without its pictures is still readable, and the
 * caller decides.
 */
export function skeletonImages(
  files: Unzipped,
  skeleton: Skeleton,
  chapterHref: string,
): { images: EmitImageFile[]; hrefs: Map<string, string>; missing: string[] } {
  const images: EmitImageFile[] = [];
  const hrefs = new Map<string, string>();
  const missing: string[] = [];
  const used = new Set<string>();
  let index = 0;
  for (const block of skeleton.blocks) {
    if (block.type !== 'image' || !block.image) continue;
    const source = archivePath(chapterHref, block.image.src);
    const bytes = file(files, source);
    const extension = basename(source).split('.').pop()?.toLowerCase() ?? '';
    const mediaType = MEDIA_TYPES[extension];
    if (!bytes || !mediaType) {
      missing.push(block.image.src);
      continue;
    }
    index += 1;
    const base = posix.basename(source);
    const name = used.has(base) ? `${index}-${base}` : base;
    used.add(name);
    const href = `images/${name}`;
    hrefs.set(block.image.src, href);
    images.push({ id: `img${index}`, href, mediaType, bytes });
  }
  return { images, hrefs, missing };
}

export interface BindOptions {
  targetLang: string;
  chapter: ChapterRef;
  chapterTitle: string;
}

export interface BoundChapter {
  chapter: EmitChapter;
  images: EmitImageFile[];
  warnings: RenderWarning[];
  missingImages: string[];
}

/**
 * A skeleton block becomes a pairs block holding one pair per unit. The target
 * pair carries re-applied runs; the source carries none, because the skeleton
 * describes formatting, not source text.
 */
export function bindChapter(
  files: Unzipped,
  skeleton: Skeleton,
  rows: Record<string, Record<string, string>>,
  options: BindOptions,
): BoundChapter {
  const units = new Map(skeleton.units.map((unit) => [unit.id, unit]));
  const { images, hrefs, missing } = skeletonImages(files, skeleton, options.chapter.href);
  const warnings: RenderWarning[] = [];
  const blocks: EmitBlock[] = [];

  for (const block of skeleton.blocks) {
    if (block.type === 'image') {
      const href = block.image ? hrefs.get(block.image.src) : undefined;
      if (!href) continue;
      blocks.push({ type: 'image', src: href, alt: block.image?.alt ?? '' });
      continue;
    }
    const pairs = blockPairs(block, units, rows, skeleton, options.targetLang, warnings);
    if (pairs.length === 0) continue;
    blocks.push({
      type: 'pairs',
      className: block.type === 'h1' ? 'title-pair' : block.type === 'p' ? 'story-p' : 'text-block',
      strong: block.type === 'h1',
      pairs,
    });
  }

  return {
    chapter: {
      id: 'c1',
      href: 'c1.xhtml',
      label: options.chapterTitle,
      title: options.chapterTitle,
      blocks,
    },
    images,
    warnings,
    missingImages: missing,
  };
}

function blockPairs(
  block: Block,
  units: Map<number, Unit>,
  rows: Record<string, Record<string, string>>,
  skeleton: Skeleton,
  targetLang: string,
  warnings: RenderWarning[],
): { source: string; target: string; sourceRuns: EmitRun[]; targetRuns: EmitRun[] }[] {
  // One pair per unit keeps the reader's per-sentence navigation and word
  // lookup working; a paragraph is still one block for paragraph mode.
  const pairs: { source: string; target: string; sourceRuns: EmitRun[]; targetRuns: EmitRun[] }[] = [];
  block.units.forEach((id, index) => {
    const unit = units.get(id);
    if (!unit) return;
    const text = rows[String(id)]?.[targetLang]?.trim() ?? '';
    if (!text) return;
    const rendered = renderBlockRuns(
      { ...block, units: [id] },
      units,
      rows,
      skeleton.refrains,
      targetLang,
    );
    warnings.push(...rendered.warnings);
    const runs: EmitRun[] = rendered.runs;
    const breaks = index === block.units.length - 1 ? 0 : Math.min(unit.br_after, 2);
    for (let count = 0; count < breaks; count += 1) runs.push({ text: '', break: true });
    pairs.push({ source: unit.text, target: text, sourceRuns: sourceRunsOf(unit), targetRuns: runs });
  });
  return pairs;
}

export interface GlossaryOptions {
  /** Heading pair; defaults to the word "Vocabulary" in each language. */
  title?: { source: string; target: string };
}

/**
 * The glossary chapter: one pair per term, in the file's order. The optional
 * note rides after the target term in parentheses, because a pair has two
 * lines and the archive has no third field — a learner reading the glossary
 * needs the hint more than the archive needs a new element.
 */
export function bindGlossary(
  skeleton: Skeleton,
  entries: Vocabulary,
  targetLang: string,
  options: GlossaryOptions = {},
): EmitChapter | undefined {
  if (entries.length === 0) return undefined;
  const sourceTitle = options.title?.source.trim() || vocabularyName(skeleton.source_lang);
  const targetTitle = options.title?.target.trim() || vocabularyName(targetLang);
  const blocks: EmitBlock[] = [
    {
      type: 'pairs',
      className: 'title-pair',
      strong: true,
      pairs: [{ source: sourceTitle, target: targetTitle }],
    },
  ];
  for (const entry of entries) {
    const target = entry.note ? `${entry.target} (${entry.note})` : entry.target;
    blocks.push({ type: 'pairs', className: 'glossary-entry', pairs: [{ source: entry.source, target }] });
  }
  return {
    id: 'glossary',
    href: 'glossary.xhtml',
    label: `${sourceTitle} · ${targetTitle}`,
    title: `${sourceTitle} ${targetTitle}`,
    blocks,
  };
}

/**
 * The source side keeps the edition's own emphasis: offsets are exact, so the
 * mask is painted straight from the marks and no rule is involved. Spaces at a
 * styled edge stay, because the runs must concatenate back to `unit.text`
 * (the pair's offsets count its characters).
 */
function sourceRunsOf(unit: Unit): EmitRun[] {
  const mask: StyleMask = new Array(unit.text.length).fill(0);
  for (const mark of unit.marks) {
    const style = mark.style === 'em' ? 1 : 2;
    const from = Math.max(0, mark.start);
    const to = Math.min(mark.end, mask.length);
    for (let index = from; index < to; index += 1) {
      if (style === 1 || mask[index] === 0) mask[index] = style;
    }
  }
  return runsFromMask(unit.text, mask, false);
}
