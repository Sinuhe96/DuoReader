/**
 * Quotation-mark handling.
 *
 * Every "which dialogue is emphasized" decision comes from a per-language
 * table instead of a regex written per book: the source's `<em>` is only
 * trusted where it already coincides with a quotation, and the translation is
 * re-emphasized from *its own* quotation marks.
 *
 * Real books are inconsistent — a curly opener closed by a straight quote, an
 * apostrophe that looks like a single quote — so a closer is only matched
 * against the quote it would close, and the straight `"` is accepted as a
 * fallback closer for any double quote. Single quotes are never a fallback:
 * `that’s` must not end a speech.
 */

export type QuotePair = [open: string, close: string];

const STRAIGHT: QuotePair = ['"', '"'];

/** Ordered by preference; the first matching opener wins at a position. */
const TABLE: Record<string, QuotePair[]> = {
  en: [['“', '”'], ['‘', '’'], STRAIGHT],
  de: [['„', '“'], ['»', '«'], ['“', '”'], ['‚', '‘']],
  fr: [['«', '»'], ['“', '”'], ['‘', '’']],
  es: [['«', '»'], ['“', '”'], ['‘', '’']],
  it: [['«', '»'], ['“', '”'], ['‘', '’']],
  pt: [['«', '»'], ['“', '”'], ['‘', '’']],
  nl: [['«', '»'], ['“', '”'], ['‘', '’']],
  ru: [['«', '»'], ['„', '“']],
  vi: [['“', '”'], ['‘', '’']],
  tr: [['“', '”'], ['«', '»']],
  pl: [['„', '”'], ['«', '»'], ['‘', '’']],
  cs: [['„', '“'], ['‚', '‘']],
  sv: [['”', '”'], ['»', '»'], ['’', '’']],
  zh: [['“', '”'], ['「', '」'], ['‘', '’']],
  ja: [['「', '」'], ['『', '』']],
  ko: [['“', '”'], ['「', '」'], ['『', '』']],
};

export const DEFAULT_QUOTES: QuotePair[] = [
  ['“', '”'],
  ['«', '»'],
  ['„', '“'],
  ['「', '」'],
  ['‘', '’'],
  STRAIGHT,
];

export function quotesFor(lang: string): QuotePair[] {
  const base = lang.toLowerCase().split(/[-_]/)[0];
  return TABLE[base] ?? DEFAULT_QUOTES;
}

export interface QuoteSpan {
  start: number;
  end: number;
}

/** Closers that may end the quote `open` started, in match order. */
function closersFor(open: string, pairs: QuotePair[]): string[] {
  if (open === '"') return ['"', '”'];
  if (open === "'") return ["'", '’'];
  const own = pairs.find(([candidate]) => candidate === open)?.[1];
  const closers = own ? [own] : [];
  if (open === '“' || open === '„' || open === '«' || open === '「' || open === '『') {
    closers.push('"');
  }
  return closers;
}

/**
 * Balanced quotation spans in `text`, non-nested, using a stack so an
 * apostrophe or an inner quote cannot close an unrelated speech. An unclosed
 * opener makes `balanced: false`, so a caller can refuse to guess rather than
 * italicize half a sentence.
 */
export function quoteSpans(text: string, lang: string): { spans: QuoteSpan[]; balanced: boolean } {
  const pairs = quotesFor(lang);
  const spans: QuoteSpan[] = [];
  const open: { at: number; closers: string[] }[] = [];
  let balanced = true;
  let index = 0;
  while (index < text.length) {
    const top = open[open.length - 1];
    if (top) {
      const closer = top.closers.find((candidate) => text.startsWith(candidate, index));
      if (closer && index > top.at) {
        open.pop();
        spans.push({ start: top.at, end: index + closer.length });
        index += closer.length;
        continue;
      }
    }
    const pair = pairs.find(([candidate]) => text.startsWith(candidate, index));
    if (pair && open.length === 0) {
      open.push({ at: index, closers: closersFor(pair[0], pairs) });
      index += pair[0].length;
      continue;
    }
    index += 1;
  }
  if (open.length > 0) balanced = false;
  return { spans, balanced };
}

/** 1 while a speech is open, 0 when it is closed, negative when unbalanced. */
export function quoteBalance(text: string, lang: string): number {
  return quoteSpans(text, lang).balanced ? 0 : 1;
}
