/**
 * Extracts a translation skeleton from an XHTML chapter.
 *
 * A unit is one line the translator works on: a sentence, a title, or a
 * fragment between line breaks. Emphasis is *described* here, never carried:
 *
 *  - `quote` when the range sits inside a quotation — reapplying the
 *    language's own quotation marks reproduces it after translation;
 *  - `phrase` when the same emphasized string occurs more than once (a
 *    refrain), handled through the `refrains` table;
 *  - `manual` otherwise, with a warning: the range is dropped rather than
 *    guessed, because a translation cannot be aligned to source offsets.
 *
 * Sentence cuts never fall inside an open quotation, so one speech is one
 * unit; `<br>` ends a unit and is counted in `br_after`.
 */
import type { RawBlock, Token } from './html.ts';
import { quoteBalance, quoteSpans } from './quotes.ts';
import type { Mark, Refrain, Skeleton, Unit, UnitRole } from './schema.ts';
import { splitSentences } from '../align/segment.ts';

export interface ExtractOptions {
  docId: string;
  lang: string;
  title: string;
}

/** Marks a break while the block is still one string. */
const DASH = '\u0001';
const TRAILING_BREAKS = /\u0001+$/;

interface Span {
  start: number;
  end: number;
  style: 'em' | 'strong';
}

interface Flat {
  text: string;
  /** Style ranges in flattened text; `DASH` counts as one character. */
  spans: Span[];
}

/** One block's tokens as a single string, breaks as a sentinel. */
function flatten(tokens: Token[]): Flat {
  let text = '';
  const spans: Span[] = [];
  for (const token of tokens) {
    if (token.kind === 'break') {
      text += DASH;
      continue;
    }
    const start = text.length;
    text += token.text;
    if (token.style) spans.push({ start, end: text.length, style: token.style });
  }
  return { text, spans };
}

/** Drops the padding a block's markup carried around its text. */
function trimBlock(flat: Flat): Flat {
  let start = 0;
  let end = flat.text.length;
  while (start < end && (flat.text[start] === ' ' || flat.text[start] === DASH)) start += 1;
  while (end > start && (flat.text[end - 1] === ' ' || flat.text[end - 1] === DASH)) end -= 1;
  const text = flat.text.slice(start, end);
  const spans = flat.spans
    .map((span) => ({
      style: span.style,
      start: Math.max(span.start, start) - start,
      end: Math.min(span.end, end) - start,
    }))
    .filter((span) => span.end > span.start);
  return { text, spans };
}

export interface Piece {
  text: string;
  /** Offset of the piece's first character in the trimmed block text. */
  start: number;
  breaksAfter: number;
  /** Style spans covering this piece, piece-relative. */
  spans: Span[];
}

/**
 * Cuts a block into units. A cut happens at a sentence end or at a line break;
 * a cut that would land inside an open quotation is skipped, so one speech
 * stays one unit, and any line break lost that way is counted in
 * `mergedBreaks`. A break at the same offset as a sentence end keeps its
 * break count.
 */
export function pieces(flat: Flat, lang: string): { pieces: Piece[]; mergedBreaks: number } {
  const spaced = flat.text.replaceAll(DASH, ' ');
  const cuts = new Map<number, number>();
  const addCut = (at: number, breaks: number): void => {
    cuts.set(at, Math.max(cuts.get(at) ?? 0, breaks));
  };

  for (let index = 0; index < flat.text.length; index += 1) {
    if (flat.text[index] !== DASH) continue;
    let end = index;
    while (end < flat.text.length && flat.text[end] === DASH) end += 1;
    addCut(end, end - index);
    index = end;
  }

  let cursor = 0;
  let balance = 0;
  for (const sentence of splitSentences(spaced, lang)) {
    const at = spaced.indexOf(sentence, cursor);
    if (at < 0) continue;
    cursor = at + sentence.length;
    balance += quoteBalance(sentence, lang);
    if (balance === 0) addCut(cursor, 0);
  }
  addCut(spaced.length, 0);

  const out: Piece[] = [];
  let mergedBreaks = 0;
  let from = 0;
  const sorted = [...cuts.keys()].sort((a, b) => a - b);
  for (const [index, at] of sorted.entries()) {
    const slice = flat.text.slice(from, at);
    const text = slice.replace(TRAILING_BREAKS, '').trim();
    const breaks = cuts.get(at) ?? 0;
    const last = index === sorted.length - 1;
    if (!text) {
      // A break sits between two cuts, so the fragment it creates is empty;
      // its count still belongs to the unit before it.
      const previous = out[out.length - 1];
      if (previous) previous.breaksAfter = Math.max(previous.breaksAfter, breaks);
      from = at;
      continue;
    }
    if (!last && quoteBalance(text, lang) !== 0) {
      // The speech is still open: keep this fragment with what follows.
      if (breaks > 0) mergedBreaks += 1;
      continue;
    }
    const start = from + (slice.length - slice.trimStart().length);
    out.push({ text, start, breaksAfter: breaks, spans: [] });
    from = at;
  }

  for (const piece of out) {
    for (const span of flat.spans) {
      const start = span.start - piece.start;
      const end = span.end - piece.start;
      if (end <= 0 || start >= piece.text.length) continue;
      piece.spans.push({
        style: span.style,
        start: Math.max(start, 0),
        end: Math.min(end, piece.text.length),
      });
    }
  }
  return { pieces: out, mergedBreaks };
}

/**
 * `“a”` → dialogue, `“a” said b, “c”` → mixed, nothing quoted → narr. Only the
 * units whose emphasized ranges coincide with quotations are anything but
 * `narr`, because only those can be re-emphasized after translation.
 */
function roleOf(text: string, spans: Span[], lang: string): UnitRole {
  const emphasis = spans.filter((span) => span.style === 'em');
  if (emphasis.length === 0) return 'narr';
  const quotes = quoteSpans(text, lang).spans;
  if (quotes.length === 0) return 'narr';
  const touches = (span: Span): boolean =>
    quotes.some((quote) => span.start < quote.end && quote.start < span.end);
  if (!emphasis.some(touches)) return 'narr';
  const outside = quotes
    .reduce((rest, quote) => rest.slice(0, quote.start) + ' '.repeat(quote.end - quote.start) + rest.slice(quote.end), text)
    .trim();
  return outside ? 'mixed' : 'dialogue';
}

/**
 * Blocks are emitted in reading order. An image block keeps its picture; a
 * text block keeps its type. Empty blocks are dropped, so block ids stay
 * dense.
 */
export function extractSkeleton(
  blocks: RawBlock[],
  refrains: Refrain[],
  options: ExtractOptions,
): Omit<Skeleton, 'stats'> {
  const units: Unit[] = [];
  const emitted: Skeleton['blocks'] = [];
  const warnings: string[] = [];
  const refrainByText = new Map(refrains.map((refrain) => [refrain.source, refrain]));

  for (const block of blocks) {
    if (block.type === 'image') {
      emitted.push({ id: emitted.length, type: 'image', units: [], image: block.image });
      continue;
    }
    const flat = trimBlock(flatten(block.tokens));
    if (!flat.text.trim()) continue;
    const blockId = emitted.length;
    const ids: number[] = [];
    const quotes = quoteSpans(flat.text, options.lang).spans;
    const cut = pieces(flat, options.lang);
    if (cut.mergedBreaks > 0) {
      warnings.push(
        `${cut.mergedBreaks} line break(s) inside a quotation were merged; ` +
          'the speech stays one unit.',
      );
    }

    for (const piece of cut.pieces) {
      const id = units.length;
      const marks: Mark[] = [];
      for (const span of piece.spans) {
        const text = piece.text.slice(span.start, span.end).trim();
        if (!text) continue;
        const start = piece.text.indexOf(text, span.start);
        const end = start + text.length;
        const offset = start + piece.start;
        const quoted = quotes.some(
          (quote) => quote.start <= offset && offset + text.length <= quote.end,
        );
        if (span.style === 'em' && quoted) {
          marks.push({ style: span.style, rule: 'quote', text, start, end });
          continue;
        }
        const refrain = refrainByText.get(text);
        if (refrain) {
          const occurrence = piece.text.slice(0, start).split(text).length;
          marks.push({ style: span.style, rule: 'refrain', text, start, end, occurrence });
          continue;
        }
        marks.push({ style: span.style, rule: 'manual', text, start, end });
        warnings.push(`manual ${span.style}: ${JSON.stringify(text)}`);
      }
      units.push({
        id,
        block: blockId,
        text: piece.text,
        role: /^h[1-6]$/.test(block.type) ? 'title' : roleOf(piece.text, piece.spans, options.lang),
        br_after: piece.breaksAfter,
        marks,
      });
      ids.push(id);
    }
    emitted.push({ id: blockId, type: block.type, units: ids });
  }
  return {
    doc_id: options.docId,
    source_lang: options.lang,
    title: options.title,
    blocks: emitted,
    units,
    refrains,
    warnings,
  };
}
