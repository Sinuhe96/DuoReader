import type { Skeleton } from './schema.ts';

/**
 * The contract the translator is given: one plain-text file in, up to three
 * out (rows, glossary, and — only when it has lines — refrains).
 *
 * The prompt deliberately states no row count: a count in a hand-copied prompt
 * goes stale, and an id set is not contiguous, so the file is the only honest
 * source of both. `brief` carries what only a human knows — the target
 * language's grammar, register, and level (e.g. `briefs/de.md`).
 */
/** `de` → `German`; the prompt reads better with a name than a tag. */
function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code.split('-')[0]) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

export function promptText(skeleton: Skeleton, target: string, brief = ''): string {
  const source = skeleton.source_lang;
  const targetName = languageName(target);
  const lines = [
    `# Translation task: ${skeleton.title}`,
    '',
    `Translate ${source} → ${target}.`,
    '',
    `\`translations.jsonl\` is the input: one JSON object per line,`,
    '`{"id": <unit id>, "role": "<role>", "text": "<plain text>"}`. Read it and',
    'work through it; this document gives no counts, because the file is the only',
    'honest source of them.',
    '',
    '## Output format',
    '',
    'Return the files and nothing else: no markdown fences, no commentary.',
    'Start each file with a line that is exactly its name, then its lines.',
    '',
    '`rows.jsonl` — one line per input row, same order, same id:',
    '',
    '```json',
    `{"id": 12, "${target}": "<translation of row 12>"}`,
    '```',
    '',
    '`vocabulary.jsonl` — the glossary, one term per line, in reading order:',
    '',
    '```json',
    `{"source": "<${source} term>", "target": "<${target} term>", "note": "<optional>"}`,
    '```',
    '',
    '`refrains.jsonl` — already written for you, one phrase per line. Add the',
    'target wording; leave `source` and `style` untouched. Return this file only',
    'when it has at least one line:',
    '',
    '```json',
    `{"source": "all by herself.", "style": "em", "target": "<${target} wording, or empty>"}`,
    '```',
    '',
    '## Vocabulary',
    '',
    'Include 6–12 entries: the plot-critical or above-level words, plus a few',
    'high-value repeated words. Give the meaning as used in the story, not a',
    'dictionary dump.',
    '',
    `\`source\` is the citation form — a noun with its article, a verb in the`,
    `infinitive, an adjective uninflected. \`target\` is that form in ${targetName}.`,
    '`note` only when it prevents an error: a plural, a separable prefix, a stem',
    'change, an irregular past. Leave it out otherwise.',
    '',
    '## Rules',
    '',
    '1. Translate `text` only. It carries no markup and none may be added.',
    '2. Never merge, split, reorder, or renumber rows: the ids are how paragraphs',
    '   and line breaks are put back, and they are not necessarily contiguous.',
    '3. A row with `role: "dialogue"` is one speech; a `"mixed"` row mixes speech',
    '   with narration. Write its quotation marks the way the target language does',
    '   (e.g. « … » for French, „ … “ for German) and keep them balanced. Keep the',
    '   same quoted passages as the source row, in the same order: never add,',
    '   drop, merge, or split one, because the reader restores italics from them.',
    '4. The row with `role: "title"` is the story title; translate it like a title,',
    '   not like a sentence.',
    '5. Keep a value on one line of plain text: no newline, no escaped markup.',
    '6. `refrains.jsonl` names phrases the source italicized in more than one',
    '   place. Put each phrase\'s target wording in `target`. If your translation',
    '   has no place for the phrase, leave `target` empty: the tool reports that',
    '   instead of guessing where the emphasis should land.',
    '7. Every above-level word you use must appear in `vocabulary.jsonl`.',
    '',
    '## Before returning, silently verify',
    '',
    '- Read `translations.jsonl` again and compare: every id appears once, in the',
    '  same order, with nothing added, dropped, merged, or renumbered.',
    '- Every translation is one line, in plain text, with no markup.',
    '- Quotation marks are balanced and are the target language\'s, not ASCII `"`.',
    '- Every `vocabulary.jsonl` source really occurs in the story, allowing for',
    '  inflected forms; no headword appears twice.',
    '- `refrains.jsonl` kept every line it was given: same `source`, no line',
    '  added or dropped.',
    '',
  ];
  const extra = brief.trim();
  if (extra) lines.push('## Language brief', '', extra, '');
  return lines.join('\n');
}
