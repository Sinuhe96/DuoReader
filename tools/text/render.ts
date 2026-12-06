/**
 * Re-applies formatting to translated rows.
 *
 * One formatting pass serves both outputs:
 *
 *  - **runs**, for the BePub emitter (`tools/bepub/emit.ts`), which writes the
 *    `<em>`/`<strong>`/`<br />` a pair carries;
 *  - **markup**, for a standalone plain-text XHTML chapter.
 *
 * Formatting comes from the skeleton, never from the translator: a unit's
 * `role` decides whether its target quotations are emphasized, and confirmed
 * `refrains` decide which words are. A `manual` mark is reported — the source
 * emphasized something the rules cannot place after translation, and guessing
 * an offset would put emphasis on the wrong words.
 *
 * Everything is resolved into a per-character style mask first, then emitted
 * as runs, so overlapping emphasis and refrains cannot produce crossing tags.
 */
import { quoteSpans } from './quotes.ts';
import type { Block, Refrain, Skeleton, Unit } from './schema.ts';

export interface RenderWarning {
  unit: number;
  message: string;
}

export interface Run {
  text: string;
  style?: 'em' | 'strong';
  /** A line break: `text` is empty and the run occupies one offset. */
  break?: true;
}

export type Style = 0 | 1 | 2; // plain | em | strong
export type StyleMask = Style[];

function escapeXml(value: string): string {
  return value.replace(/[&<>"]/g, (character) =>
    character === '&' ? '&amp;' : character === '<' ? '&lt;' : character === '>' ? '&gt;' : '&quot;',
  );
}

/** Paints `ranges` onto `mask`; emphasis wins over strong. */
function paint(mask: Style[], ranges: { start: number; end: number }[], style: Style): void {
  for (const range of ranges) {
    const from = Math.max(range.start, 0);
    const to = Math.min(range.end, mask.length);
    for (let index = from; index < to; index += 1) {
      if (style === 1 || mask[index] === 0) mask[index] = style;
    }
  }
}

/** Target-language occurrences of the source's emphasized refrains. */
function refrainRanges(
  text: string,
  unit: Unit,
  refrains: Refrain[],
  lang: string,
  warnings: RenderWarning[],
): { ranges: { start: number; end: number }[]; style: Style }[] {
  const groups = new Map<string, { ranges: { start: number; end: number }[]; style: Style }>();
  for (const mark of unit.marks) {
    if (mark.rule !== 'refrain') continue;
    const refrain = refrains.find((candidate) => candidate.source === mark.text);
    if (!refrain) continue;
    const target = refrain.target[lang];
    if (!target) {
      warnings.push({
        unit: unit.id,
        message: `refrain "${refrain.source}" has no ${lang} wording; it stays plain`,
      });
      continue;
    }
    let found = -1;
    let from = 0;
    for (let seen = 0; seen < (mark.occurrence ?? 1); seen += 1) {
      found = text.indexOf(target, from);
      if (found < 0) break;
      from = found + target.length;
    }
    if (found < 0) {
      warnings.push({
        unit: unit.id,
        message: `refrain "${target}" not found in the translation; it stays plain`,
      });
      continue;
    }
    const key = `${mark.style}:${target}`;
    const group = groups.get(key) ?? { ranges: [], style: mark.style === 'em' ? 1 : 2 };
    group.ranges.push({ start: found, end: found + target.length });
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * One unit's target styling. Source offsets do not survive translation, so a
 * quotation is matched by its position in the unit: the nth emphasized
 * quotation takes the nth quotation of the target. Emphasis is reproduced only
 * where the source emphasized, so a quote the author left plain stays plain.
 */
function unitStyles(
  unit: Unit,
  text: string,
  refrains: Refrain[],
  lang: string,
): { mask: Style[]; warnings: RenderWarning[] } {
  const warnings: RenderWarning[] = [];
  const mask: Style[] = new Array(text.length).fill(0);
  const quotes = quoteSpans(text, lang).spans;
  const emphasized = unit.marks.filter((mark) => mark.rule === 'quote' && mark.style === 'em');
  if (emphasized.length > 0 && quotes.length < emphasized.length) {
    warnings.push({
      unit: unit.id,
      message: `source has ${emphasized.length} italicized quotation(s), the target ${quotes.length}; ` +
        'the extra ones stay plain',
    });
  }
  for (let index = 0; index < emphasized.length; index += 1) {
    const quote = quotes[index];
    if (quote) paint(mask, [quote], 1);
  }
  for (const mark of unit.marks) {
    if (mark.rule !== 'manual') continue;
    warnings.push({
      unit: unit.id,
      message: `source emphasized ${JSON.stringify(mark.text)} outside a quotation; it stays plain in the target`,
    });
  }
  for (const group of refrainRanges(text, unit, refrains, lang, warnings)) {
    paint(mask, group.ranges, group.style);
  }
  return { mask, warnings };
}

/**
 * A mask as runs. Styled runs lose their edge spaces by default so markup does
 * not carry them (`<em>text </em>` becomes `<em>text</em> `); pass
 * `trim = false` when the runs must concatenate back to `text` exactly, as the
 * source side of a pair must, because its offsets count characters.
 */
export function runsFromMask(text: string, mask: StyleMask, trim = true): Run[] {
  const runs: Run[] = [];
  let index = 0;
  while (index < text.length) {
    const style = mask[index];
    let end = index;
    while (end < text.length && mask[end] === style) end += 1;
    let start = index;
    let stop = end;
    if (trim && style !== 0) {
      while (start < stop && text[start] === ' ') start += 1;
      while (stop > start && text[stop - 1] === ' ') stop -= 1;
    }
    if (start < stop) {
      const piece = text.slice(start, stop);
      runs.push(style === 1 ? { text: piece, style: 'em' } : style === 2 ? { text: piece, style: 'strong' } : { text: piece });
    }
    index = end;
  }
  return runs;
}

/**
 * Runs for one unit. Whitespace at a styled run's edges is left plain, so a
 * translated `“x” ` never puts a trailing space inside `<em>`.
 */
export function unitRuns(
  unit: Unit,
  text: string,
  refrains: Refrain[],
  lang: string,
): { runs: Run[]; warnings: RenderWarning[] } {
  const { mask, warnings } = unitStyles(unit, text, refrains, lang);
  return { runs: runsFromMask(text, mask), warnings };
}

/** Runs as XHTML, for the standalone chapter. */
export function runsToMarkup(runs: Run[]): string {
  return runs
    .map((run) => {
      if (run.break) return '<br />';
      const text = escapeXml(run.text);
      return run.style ? `<${run.style}>${text}</${run.style}>` : text;
    })
    .join('');
}

export interface BlockRuns {
  runs: Run[];
  warnings: RenderWarning[];
  untranslated: number[];
}

/**
 * A block's runs: its units joined by plain spaces, or by a break where the
 * source had one. Units without a row are skipped, and their breaks are owed
 * to the next rendered unit so a half-translated paragraph keeps its shape.
 */
export function renderBlockRuns(
  block: Block,
  units: Map<number, Unit>,
  rows: Record<string, Record<string, string>>,
  refrains: Refrain[],
  targetLang: string,
): BlockRuns {
  const warnings: RenderWarning[] = [];
  const untranslated: number[] = [];
  const runs: Run[] = [];
  let pending = 0;
  let rendered = false;
  for (const id of block.units) {
    const unit = units.get(id);
    if (!unit) continue;
    const text = rows[String(id)]?.[targetLang]?.trim() ?? '';
    const breaks = Math.min(unit.br_after, 2);
    if (!text) {
      untranslated.push(id);
      pending = Math.max(pending, breaks);
      continue;
    }
    if (rendered) {
      if (pending > 0) for (let index = 0; index < pending; index += 1) runs.push({ text: '', break: true });
      else runs.push({ text: ' ' });
    }
    const output = unitRuns(unit, text, refrains, targetLang);
    runs.push(...output.runs);
    warnings.push(...output.warnings);
    rendered = true;
    pending = breaks;
  }
  return { runs, warnings, untranslated };
}

export interface RenderResult {
  html: string;
  warnings: RenderWarning[];
  untranslated: number[];
}

/** The whole chapter as a standalone plain-text XHTML file. */
export function renderDocument(
  skeleton: Skeleton,
  rows: Record<string, Record<string, string>>,
  targetLang: string,
): RenderResult {
  const units = new Map(skeleton.units.map((unit) => [unit.id, unit]));
  const warnings: RenderWarning[] = [];
  const untranslated: number[] = [];
  const body: string[] = [];
  for (const block of skeleton.blocks) {
    if (block.type === 'image') {
      if (block.image) {
        body.push(
          `<div class="illustration"><img src="${escapeXml(block.image.src)}" alt="${escapeXml(
            block.image.alt,
          )}"/></div>`,
        );
      }
      continue;
    }
    const rendered = renderBlockRuns(block, units, rows, skeleton.refrains, targetLang);
    warnings.push(...rendered.warnings);
    untranslated.push(...rendered.untranslated);
    const markup = runsToMarkup(rendered.runs);
    if (!markup.trim()) continue;
    body.push(`<${block.type}>${markup}</${block.type}>`);
  }
  const html = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="${escapeXml(targetLang)}" xml:lang="${escapeXml(targetLang)}">
  <head><title>${escapeXml(skeleton.title)}</title></head>
  <body>${body.join('')}</body>
</html>
`;
  return { html, warnings, untranslated };
}
