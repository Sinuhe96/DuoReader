/**
 * Extracts the images one chapter of an EPUB references.
 *
 * `npm run epub-images -- "test_data/Fable Stories.epub" "The Little Red Hen" stories/little-red-hen/images`
 *
 * The chapter argument is the human title from the NCX (case-insensitive,
 * trailing empty parentheses ignored) or, as a fallback, a substring of the
 * spine document's href. `--list` prints every chapter title and href. Files
 * are written with their basename, in document order; stdout is a JSON array
 * ready to paste into `book.json`'s `images`.
 *
 * This is the one step the BePub emitter cannot do: pulling illustrations out
 * of a full EPUB. Everything after extraction is `build.ts` work.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, type Unzipped } from 'fflate';
import { JSDOM } from 'jsdom';

import { parseXhtml } from '../lib/xhtml.ts';

const decoder = new TextDecoder('utf-8');

const MEDIA_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

export interface ExtractedImage {
  /** Basename written to the output directory. */
  file: string;
  /** Absolute path inside the archive. */
  href: string;
  mediaType: string;
  bytes: Uint8Array;
}

function resolveHref(base: string, href: string): string {
  const clean = decodeURIComponent(href.split('#')[0].split('?')[0]);
  return posix
    .normalize(posix.join(posix.dirname(base), clean).replaceAll('\\', '/'))
    .replace(/^\/+/, '');
}

export function file(files: Unzipped, path: string): Uint8Array | undefined {
  if (files[path]) return files[path];
  const wanted = path.toLowerCase();
  const key = Object.keys(files).find((candidate) => candidate.toLowerCase() === wanted);
  return key ? files[key] : undefined;
}

function elements(root: Document | Element, localName: string): Element[] {
  const namespaced = Array.from(root.getElementsByTagNameNS('*', localName));
  if (namespaced.length > 0) return namespaced;
  return Array.from(root.getElementsByTagName(localName));
}

function findOpf(files: Unzipped): string {
  const container = file(files, 'META-INF/container.xml');
  if (container) {
    const dom = new JSDOM(decoder.decode(container), { contentType: 'application/xml' });
    const rootfile = elements(dom.window.document, 'rootfile')[0];
    const path = rootfile?.getAttribute('full-path');
    if (path) return path;
  }
  const candidate = Object.keys(files).find((path) => path.toLowerCase().endsWith('.opf'));
  if (!candidate) throw new Error('EPUB has no package document.');
  return candidate;
}

function spineDocuments(files: Unzipped, opfPath: string): string[] {
  const opfBytes = file(files, opfPath);
  if (!opfBytes) throw new Error(`EPUB is missing ${opfPath}.`);
  const opf = new JSDOM(decoder.decode(opfBytes), {
    contentType: 'application/xml',
  }).window.document;
  const items = new Map<string, string>();
  for (const item of elements(opf, 'item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) items.set(id, resolveHref(opfPath, href));
  }
  return elements(opf, 'itemref')
    .filter((item) => item.getAttribute('linear') !== 'no')
    .map((item) => items.get(item.getAttribute('idref') ?? ''))
    .filter((href): href is string => Boolean(href));
}

export interface ChapterRef {
  href: string;
  title: string;
}

/** Strips a trailing empty annotation such as "The Little Red Hen ()". */
function normalizeTitle(value: string): string {
  return value
    .normalize('NFC')
    .replace(/\s*\(\s*\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function ncxPath(files: Unzipped, opfPath: string): string | undefined {
  const opfBytes = file(files, opfPath);
  if (opfBytes) {
    const opf = new JSDOM(decoder.decode(opfBytes), {
      contentType: 'application/xml',
    }).window.document;
    const item = elements(opf, 'item').find(
      (candidate) => candidate.getAttribute('media-type') === 'application/x-dtbncx+xml',
    );
    const href = item?.getAttribute('href');
    if (href) return resolveHref(opfPath, href);
  }
  return Object.keys(files).find((path) => path.toLowerCase().endsWith('.ncx'));
}

/** Spine documents with their NCX labels, in reading order. */
export function listChapters(files: Unzipped): ChapterRef[] {
  const opfPath = findOpf(files);
  const spine = spineDocuments(files, opfPath);
  const titles = new Map<string, string>();
  const ncx = ncxPath(files, opfPath);
  if (ncx) {
    const bytes = file(files, ncx);
    if (bytes) {
      const ncxDocument = new JSDOM(decoder.decode(bytes), {
        contentType: 'application/xml',
      }).window.document;
      for (const navPoint of elements(ncxDocument, 'navPoint')) {
        const label = elements(navPoint, 'navLabel')[0];
        const text = elements(label ?? navPoint, 'text')[0]?.textContent?.trim();
        const src = elements(navPoint, 'content')[0]?.getAttribute('src');
        if (!src) continue;
        const href = resolveHref(ncx, src).toLowerCase();
        if (text && !titles.has(href)) titles.set(href, text);
      }
    }
  }
  return spine.map((href) => {
    const title = titles.get(href.toLowerCase());
    const fallback = basename(href).replace(/\.[^.]+$/, '').replace(/^[0-9]+_?/, '');
    return { href, title: title ?? fallback };
  });
}

/** Resolves a human chapter title first, then falls back to an href substring. */
export function resolveChapter(files: Unzipped, match: string): ChapterRef {
  const chapters = listChapters(files);
  const wanted = normalizeTitle(match);
  let candidates = chapters.filter((chapter) => normalizeTitle(chapter.title) === wanted);
  if (candidates.length === 0) {
    candidates = chapters.filter((chapter) => normalizeTitle(chapter.title).includes(wanted));
  }
  if (candidates.length === 0) {
    const href = match.toLowerCase();
    candidates = chapters.filter((chapter) => chapter.href.toLowerCase().includes(href));
  }
  if (candidates.length === 1) return candidates[0];
  const listing = chapters
    .map((chapter) => `  ${chapter.title} — ${chapter.href}`)
    .join('\n');
  if (candidates.length === 0) {
    throw new Error(`No chapter matches "${match}". Chapters:\n${listing}`);
  }
  const matched = candidates
    .map((chapter) => `  ${chapter.title} — ${chapter.href}`)
    .join('\n');
  throw new Error(`"${match}" matches several chapters:\n${matched}`);
}

/** Images referenced by the first spine document whose title or href matches. */
export function findChapterImages(
  files: Unzipped,
  chapterMatch: string,
): { chapter: ChapterRef; images: ExtractedImage[] } {
  const chapter = resolveChapter(files, chapterMatch);

  const bytes = file(files, chapter.href);
  if (!bytes) throw new Error(`EPUB is missing ${chapter.href}.`);
  const dom = parseXhtml(decoder.decode(bytes));

  const images: ExtractedImage[] = [];
  const seen = new Set<string>();
  const names = new Map<string, string>();
  for (const element of Array.from(dom.querySelectorAll('img, image'))) {
    const href =
      element.getAttribute('src') ??
      element.getAttribute('xlink:href') ??
      element.getAttribute('href');
    if (!href) continue;
    const source = resolveHref(chapter.href, href);
    if (seen.has(source)) continue;
    seen.add(source);

    const imageBytes = file(files, source);
    if (!imageBytes) continue;
    const name = basename(source);
    const taken = names.get(name);
    if (taken && taken !== source) {
      throw new Error(`${source} and ${taken} share the name ${name}.`);
    }
    names.set(name, source);
    const extension = name.split('.').pop()?.toLowerCase() ?? '';
    const mediaType = MEDIA_TYPES[extension];
    if (!mediaType) throw new Error(`${source}: unsupported image type.`);
    images.push({ file: name, href: source, mediaType, bytes: imageBytes });
  }
  return { chapter, images };
}

export interface ExtractImagesResult {
  chapter: ChapterRef;
  names: string[];
}

export async function extractChapterImages(
  path: string,
  chapterMatch: string,
  outDir: string,
): Promise<ExtractImagesResult> {
  const files = unzipSync(new Uint8Array(await readFile(path)));
  const { chapter, images } = findChapterImages(files, chapterMatch);
  if (images.length === 0) throw new Error(`No images found in "${chapterMatch}".`);

  await mkdir(outDir, { recursive: true });
  for (const image of images) await writeFile(join(outDir, image.file), image.bytes);
  return { chapter, names: images.map((image) => image.file) };
}

async function main(): Promise<void> {
  const [epub, chapter, outDir] = process.argv.slice(2);
  if (!epub) {
    console.error(
      'Usage: npm run epub-images -- <epub> --list\n' +
        '       npm run epub-images -- <epub> <chapter-title-or-href> <images-dir>',
    );
    process.exitCode = 1;
    return;
  }
  if (chapter === '--list') {
    const files = unzipSync(new Uint8Array(await readFile(epub)));
    for (const entry of listChapters(files)) console.log(`${entry.title} — ${entry.href}`);
    return;
  }
  if (!chapter || !outDir) {
    console.error(
      'Usage: npm run epub-images -- <epub> --list\n' +
        '       npm run epub-images -- <epub> <chapter-title-or-href> <images-dir>',
    );
    process.exitCode = 1;
    return;
  }
  const result = await extractChapterImages(epub, chapter, outDir);
  const prefix = basename(outDir);
  console.error(`Chapter: ${result.chapter.title} — ${result.chapter.href}`);
  console.log(
    JSON.stringify(
      result.names.map((name) => ({ file: `${prefix}/${name}` })),
      null,
      2,
    ),
  );
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : '';
if (invoked === fileURLToPath(import.meta.url)) await main();
