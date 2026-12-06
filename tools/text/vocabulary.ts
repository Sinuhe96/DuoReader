/**
 * `vocabulary.jsonl`: the glossary the translator supplies beside the rows.
 *
 * The old model JSON carried `key_vocabulary` inside the same document as the
 * sentences. Here a row is keyed by a unit id and a term is not, so the
 * glossary is its own file: one line per term, in the order the glossary
 * chapter should read. `source` is in the skeleton's language, `target` in the
 * language the rows are translated into, `note` is an optional learner hint.
 */
import type { Vocabulary, VocabularyEntry } from './schema.ts';

/**
 * Reads JSONL, or a bare JSON array. A blank line is skipped; a line that does
 * not parse is an error with its number, because silently dropping a term is
 * exactly the failure this file exists to prevent.
 */
export function parseVocabulary(source: string): Vocabulary {
  const trimmed = source.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed)) throw new Error('vocabulary.jsonl: expected an array of terms');
    return parsed.map(entry);
  }
  return trimmed.split(/\r?\n/).map((line, index) => {
    if (!line.trim()) return undefined;
    try {
      return entry(JSON.parse(line) as unknown);
    } catch (cause) {
      throw new Error(`vocabulary.jsonl line ${index + 1}: ${(cause as Error).message}`);
    }
  }).filter((value): value is VocabularyEntry => value !== undefined);
}

function entry(value: unknown): VocabularyEntry {
  if (!value || typeof value !== 'object') throw new Error('expected an object');
  const record = value as Record<string, unknown>;
  const source = typeof record.source === 'string' ? record.source.trim() : '';
  const target = typeof record.target === 'string' ? record.target.trim() : '';
  const note = typeof record.note === 'string' ? record.note.trim() : undefined;
  if (!source) throw new Error('missing "source"');
  if (!target) throw new Error('missing "target"');
  return note ? { source, target, note } : { source, target };
}

/** The file `extract` leaves beside the rows: empty, ready to fill. */
export function formatVocabulary(entries: Vocabulary): string {
  return entries.map((item) => JSON.stringify(item)).join('\n') + (entries.length > 0 ? '\n' : '');
}
