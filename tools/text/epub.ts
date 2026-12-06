/**
 * EPUB access for the translation tools: which spine document a chapter title
 * means, its language, and its markup. Thumbnail-level reuse of the image
 * tool's title matcher, so `--chapter "The Oak Tree"` means the same thing in
 * both commands.
 */
import { JSDOM } from 'jsdom';
import type { Unzipped } from 'fflate';

import { file, listChapters, resolveChapter } from '../bepub/epub-images.ts';

const decoder = new TextDecoder('utf-8');

export interface ChapterSource {
  href: string;
  title: string;
  /** `dc:language` from the OPF, or the caller's fallback. */
  lang: string;
  html: string;
}

function packagePath(files: Unzipped): string | undefined {
  const container = file(files, 'META-INF/container.xml');
  if (container) {
    const document = new JSDOM(decoder.decode(container), { contentType: 'application/xml' })
      .window.document;
    const rootfile = document.getElementsByTagName('rootfile')[0];
    const path = rootfile?.getAttribute('full-path');
    if (path) return path;
  }
  return Object.keys(files).find((path) => path.toLowerCase().endsWith('.opf'));
}

export function packageLanguage(files: Unzipped): string | undefined {
  const path = packagePath(files);
  if (!path) return undefined;
  const bytes = file(files, path);
  if (!bytes) return undefined;
  const document = new JSDOM(decoder.decode(bytes), { contentType: 'application/xml' }).window.document;
  const language = Array.from(document.getElementsByTagName('*')).find(
    (element) => element.localName === 'language',
  );
  const value = language?.textContent?.trim().toLowerCase();
  return value ? value.split(/[-_]/)[0] : undefined;
}

export function chapterSource(
  files: Unzipped,
  match: string,
  fallbackLang = 'en',
): ChapterSource {
  const chapter = resolveChapter(files, match);
  const bytes = file(files, chapter.href);
  if (!bytes) throw new Error(`EPUB is missing ${chapter.href}.`);
  return {
    href: chapter.href,
    title: chapter.title.replace(/\s*\(\s*\)\s*$/, '').trim(),
    lang: packageLanguage(files) ?? fallbackLang,
    html: decoder.decode(bytes),
  };
}

export { listChapters };
