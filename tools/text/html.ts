/**
 * XHTML reading for the translation skeleton.
 *
 * A chapter is reduced to its text-bearing blocks. Inline emphasis becomes
 * style tokens so the extractor can classify each range; an inline image
 * splits its block, exactly as `src/reader/parse.ts` does, so a rebuilt
 * edition puts the picture back at the same place in the flow.
 *
 * The walk mirrors the reader: `div.w-embed` is an illustration wrapper, each
 * block-level element starts a block, and unknown inline elements contribute
 * only their text (counted in `unwrapped`).
 */
import { JSDOM } from 'jsdom';

import type { BlockType, MarkStyle } from './schema.ts';

export type Token =
  | { kind: 'text'; text: string; style?: MarkStyle }
  | { kind: 'break' };

export interface RawBlock {
  type: BlockType;
  tokens: Token[];
  image?: { src: string; alt: string };
}

export interface RawChapter {
  blocks: RawBlock[];
  /** Elements that carried text but no formatting, by tag name. */
  unwrapped: Record<string, number>;
  warnings: string[];
}

const BLOCK_TAGS: Record<string, BlockType> = {
  h1: 'h1',
  h2: 'h2',
  h3: 'h3',
  h4: 'h3',
  h5: 'h3',
  h6: 'h3',
  p: 'p',
  li: 'li',
  blockquote: 'blockquote',
  dd: 'blockquote',
};

/** Tags whose content is structure, not prose. */
const SKIP_TAGS: Record<string, true> = { script: true, style: true, head: true, title: true };

/** Elements that carry a style the skeleton keeps, or none it drops. */
const WRAPPERS: Record<string, true> = {
  a: true,
  span: true,
  sup: true,
  sub: true,
  font: true,
  small: true,
  big: true,
};

/** Invisible characters that would otherwise survive as text. */
const ZERO_WIDTH = /[\u200b-\u200d\ufeff]/g;

export function readChapter(html: string): RawChapter {
  const document = new JSDOM(html, { contentType: 'text/html' }).window.document;
  const blocks: RawBlock[] = [];
  const unwrapped: Record<string, number> = {};
  const warnings: string[] = [];

  const styleOf = (tag: string): MarkStyle | undefined =>
    tag === 'em' || tag === 'i' ? 'em' : tag === 'b' || tag === 'strong' || tag === 'u' ? 'strong' : undefined;

  const imageOf = (element: Element): { src: string; alt: string } | undefined => {
    const src =
      element.getAttribute('src') ??
      element.getAttribute('xlink:href') ??
      element.getAttribute('href');
    return src ? { src, alt: element.getAttribute('alt') ?? '' } : undefined;
  };

  /**
   * One block element's inline content. Text before an image is a block, the
   * image is its own block, and the text after it starts the next one; a
   * leading or trailing `<br>` is dropped by the extractor, not here.
   */
  const render = (element: Element, type: BlockType): void => {
    let tokens: Token[] = [];
    const flush = (): void => {
      if (tokens.length > 0) blocks.push({ type, tokens });
      tokens = [];
    };
    const collect = (node: Element, style: MarkStyle | undefined): void => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          const text = (child.nodeValue ?? '').replace(ZERO_WIDTH, '').replace(/\s+/g, ' ');
          if (text) tokens.push(style ? { kind: 'text', text, style } : { kind: 'text', text });
          continue;
        }
        if (child.nodeType !== 1) continue;
        const nested = child as Element;
        const tag = nested.localName.toLowerCase();
        if (SKIP_TAGS[tag]) continue;
        if (tag === 'br') {
          tokens.push({ kind: 'break' });
          continue;
        }
        if (tag === 'img' || tag === 'image') {
          const image = imageOf(nested);
          if (!image) continue;
          flush();
          blocks.push({ type: 'image', tokens: [], image });
          continue;
        }
        const inline = styleOf(tag);
        if (inline) collect(nested, inline);
        else {
          if (!WRAPPERS[tag]) unwrapped[tag] = (unwrapped[tag] ?? 0) + 1;
          collect(nested, style);
        }
      }
    };
    collect(element, undefined);
    flush();
  };

  const visit = (element: Element): void => {
    for (const child of Array.from(element.children)) {
      const tag = child.localName.toLowerCase();
      if (tag === 'div' && child.classList.contains('w-embed')) {
        for (const image of Array.from(child.getElementsByTagName('image'))) {
          const found = imageOf(image);
          if (found) blocks.push({ type: 'image', tokens: [], image: found });
        }
        continue;
      }
      const type = BLOCK_TAGS[tag];
      if (type) {
        render(child, type);
        continue;
      }
      if (tag === 'img' || tag === 'image') {
        const found = imageOf(child);
        if (found) blocks.push({ type: 'image', tokens: [], image: found });
        continue;
      }
      visit(child);
    }
  };

  visit(document.body);
  if (document.querySelector('ruby')) {
    warnings.push('ruby annotations are read as plain text; pronunciation is lost.');
  }
  return { blocks, unwrapped, warnings };
}
