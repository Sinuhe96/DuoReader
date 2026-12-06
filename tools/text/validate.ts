/**
 * Checks a translated row set against its skeleton before the chapter is
 * trusted. Everything here is deterministic and cheap, so it can run in CI or
 * before a build; the point is to fail loudly on the three mistakes that
 * actually happen:
 *
 *  - a row is missing, duplicated, or names a unit that does not exist;
 *  - a translation smuggles markup or a line break into plain text;
 *  - the target's quotation marks are unbalanced, so emphasis would land on
 *    half a sentence.
 */
import { quoteSpans } from './quotes.ts';
import type { Skeleton, Vocabulary } from './schema.ts';

export type IssueLevel = 'error' | 'warning';

export interface Issue {
  level: IssueLevel;
  unit?: number;
  message: string;
}

export interface ValidationSummary {
  units: number;
  translated: number;
  untranslated: number;
  emphasizedQuotes: number;
  refrains: number;
  vocabulary: number;
  issues: Issue[];
}

const MARKUP = /<[a-z/!][^>]*>/i;

/**
 * `rows` may hold more ids than the skeleton (a translator answered a stale
 * file) — those are errors, because the extra row is work that will silently
 * disappear.
 */
export function validateRows(
  skeleton: Skeleton,
  rows: Record<string, Record<string, string>>,
  targetLang: string,
): ValidationSummary {
  const issues: Issue[] = [];
  const known = new Set(skeleton.units.map((unit) => String(unit.id)));
  for (const id of Object.keys(rows)) {
    if (!known.has(id)) issues.push({ level: 'error', message: `row ${id} is not a unit of this skeleton` });
  }

  let translated = 0;
  let emphasizedQuotes = 0;
  for (const unit of skeleton.units) {
    const text = rows[String(unit.id)]?.[targetLang]?.trim() ?? '';
    if (!text) continue;
    translated += 1;
    if (MARKUP.test(text)) {
      issues.push({ level: 'error', unit: unit.id, message: 'the translation contains markup' });
    }
    if (text.includes('\n')) {
      issues.push({ level: 'error', unit: unit.id, message: 'the translation spans more than one line' });
    }
    const quoted = unit.marks.filter((mark) => mark.rule === 'quote');
    emphasizedQuotes += quoted.length;
    if (quoted.length > 0) {
      const scan = quoteSpans(text, targetLang);
      if (!scan.balanced) {
        issues.push({
          level: 'error',
          unit: unit.id,
          message: `unbalanced quotation marks in the ${targetLang} text`,
        });
      } else if (scan.spans.length < quoted.length) {
        issues.push({
          level: 'warning',
          unit: unit.id,
          message: `${quoted.length} italicized quotation(s) in the source, ${scan.spans.length} in the target`,
        });
      }
    }
    for (const mark of unit.marks) {
      if (mark.rule !== 'manual') continue;
      issues.push({
        level: 'warning',
        unit: unit.id,
        message: `source emphasized ${JSON.stringify(mark.text)}; the target stays plain`,
      });
    }
  }

  const untranslated = skeleton.units.length - translated;
  if (untranslated > 0) {
    issues.push({
      level: 'warning',
      message: `${untranslated} of ${skeleton.units.length} units have no ${targetLang} text`,
    });
  }
  for (const refrain of skeleton.refrains) {
    if (refrain.confirmed && !refrain.target[targetLang]) {
      issues.push({
        level: 'error',
        message: `refrain ${JSON.stringify(refrain.source)} is confirmed but has no ${targetLang} wording`,
      });
    }
  }
  return {
    units: skeleton.units.length,
    translated,
    untranslated,
    emphasizedQuotes,
    vocabulary: 0,
    refrains: skeleton.refrains.filter((refrain) => refrain.confirmed).length,
    issues,
  };
}

/** `true` when nothing at error level was found. */
export function isClean(summary: ValidationSummary): boolean {
  return !summary.issues.some((issue) => issue.level === 'error');
}

export function formatSummary(summary: ValidationSummary): string {
  const errors = summary.issues.filter((issue) => issue.level === 'error').length;
  const warnings = summary.issues.length - errors;
  const lines = [
    `units ${summary.units} · translated ${summary.translated} · untranslated ${summary.untranslated}`,
    `vocabulary ${summary.vocabulary} · ` +
    `italicized quotations ${summary.emphasizedQuotes} · confirmed refrains ${summary.refrains}`,
    `errors ${errors} · warnings ${warnings}`,
  ];
  for (const issue of summary.issues.slice(0, 40)) {
    const where = issue.unit === undefined ? '' : `unit ${issue.unit}: `;
    lines.push(`  ${issue.level === 'error' ? '×' : '!'} ${where}${issue.message}`);
  }
  if (summary.issues.length > 40) lines.push(`  … ${summary.issues.length - 40} more`);
  return lines.join('\n');
}

/** Function words that say nothing about whether a citation form is present. */
const STOPWORDS = new Set(['a', 'an', 'the', 'of', 'to', 'and', 'or', 'in', 'on', 'at', 'for', 'with']);

/**
 * A citation form rarely occurs verbatim: `a worm` is `worms` in the text and
 * `to peck` is `pecks`. Presence is therefore any content word of the term
 * found as a stem; the check is a hint for a human, not a gate.
 */
function containsTerm(body: string, term: string): boolean {
  if (body.includes(term)) return true;
  return term
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token))
    .some((token) => body.includes(token));
}

/** Case- and whitespace-insensitive, so `The Fox` matches `the fox`. */
function normalized(value: string): string {
  return value.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Checks the glossary the translator supplied. A source term that the chapter
 * never says is a warning, not an error: the citation form a dictionary uses
 * (`laufen`) legitimately differs from the inflected text (`läuft`). A
 * duplicate source term is an error, because two targets for one headword
 * cannot both be right.
 */
export function validateVocabulary(skeleton: Skeleton, entries: Vocabulary): Issue[] {
  const issues: Issue[] = [];
  const body = normalized(skeleton.units.map((unit) => unit.text).join(' '));
  const seen = new Map<string, number>();
  entries.forEach((entry, index) => {
    const where = `vocabulary ${index + 1} (${JSON.stringify(entry.source)})`;
    for (const field of ['source', 'target', 'note'] as const) {
      const value = entry[field];
      if (!value) continue;
      if (MARKUP.test(value)) issues.push({ level: 'error', message: `${where}: \`${field}\` contains markup` });
      if (/[\r\n]/.test(value)) issues.push({ level: 'error', message: `${where}: \`${field}\` spans more than one line` });
    }
    const key = normalized(entry.source);
    const first = seen.get(key);
    if (first !== undefined) {
      issues.push({
        level: 'error',
        message: `${where} repeats the source term of vocabulary ${first + 1}`,
      });
    } else {
      seen.set(key, index);
    }
    if (!containsTerm(body, key)) {
      issues.push({
        level: 'warning',
        message: `${where}: none of its words occur in the chapter; check the citation form`,
      });
    }
  });
  return issues;
}
