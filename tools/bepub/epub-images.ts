/**
 * Extracts the images one chapter of an EPUB references.
 *
 * `npm run epub-images -- "test_data/Fable Stories.epub" 0000_The_Little_Red_Hen_ stories/little-red-hen/images`
 *
 * The chapter argument matches a spine document's href (case-insensitive
 * substring). Files are written with their basename, in document order; stdout
 * is a JSON array ready to paste into `book.json`'s `images`.
 *
 * This is the one step the BePub emitter cannot do: pulling illustrations out
 * of a full EPUB. Everything after extraction is `build.ts` work.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, type Unzipped } from 'fflate';
import { JSDOM } from 'jsdom';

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

function file(files: Unzipped, path: string): Uint8Array | undefined {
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

/** Images referenced by the first spine document whose href matches. */
export function findChapterImages(
  files: Unzipped,
  chapterMatch: string,
): { chapter: string; images: ExtractedImage[] } {
  const opfPath = findOpf(files);
  const wanted = chapterMatch.toLowerCase();
  const chapter = spineDocuments(files, opfPath).find((href) =>
    href.toLowerCase().includes(wanted),
  );
  if (!chapter) throw new Error(`No spine document matches "${chapterMatch}".`);

  const bytes = file(files, chapter);
  if (!bytes) throw new Error(`EPUB is missing ${chapter}.`);
  const dom = new JSDOM(decoder.decode(bytes), { contentType: 'text/html' }).window.document;

  const images: ExtractedImage[] = [];
  const seen = new Set<string>();
  const names = new Map<string, string>();
  for (const element of Array.from(dom.querySelectorAll('img, image'))) {
    const href =
      element.getAttribute('src') ??
      element.getAttribute('xlink:href') ??
      element.getAttribute('href');
    if (!href) continue;
    const source = resolveHref(chapter, href);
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

export async function extractChapterImages(
  path: string,
  chapterMatch: string,
  outDir: string,
): Promise<string[]> {
  const files = unzipSync(new Uint8Array(await readFile(path)));
  const { images } = findChapterImages(files, chapterMatch);
  if (images.length === 0) throw new Error(`No images found in "${chapterMatch}".`);

  await mkdir(outDir, { recursive: true });
  for (const image of images) await writeFile(join(outDir, image.file), image.bytes);
  return images.map((image) => image.file);
}

async function main(): Promise<void> {
  const [epub, chapter, outDir] = process.argv.slice(2);
  if (!epub || !chapter || !outDir) {
    console.error(
      'Usage: npm run epub-images -- <epub> <chapter-href-substring> <images-dir>',
    );
    process.exitCode = 1;
    return;
  }
  const names = await extractChapterImages(epub, chapter, outDir);
  const prefix = basename(outDir);
  console.log(
    JSON.stringify(
      names.map((name) => ({ file: `${prefix}/${name}` })),
      null,
      2,
    ),
  );
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : '';
if (invoked === fileURLToPath(import.meta.url)) await main();
