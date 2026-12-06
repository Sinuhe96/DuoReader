/**
 * Refrains: phrases the source emphasizes that punctuation cannot reproduce.
 *
 * `extract` fills the file from repeated emphasized strings with an empty
 * `target`; the translator adds the wording; a non-empty target is what
 * re-applies the emphasis. `refrains.jsonl` is a channel like the other two —
 * one object per line, the source side written by the tool so the translator
 * never has to find the phrases in the row text:
 *
 * @example refrains.jsonl
 *   {"source": "all by herself.", "style": "em", "target": "ganz allein."}
 *   {"source": "all the way", "style": "em", "target": ""}
 */
import { readFile, writeFile } from 'node:fs/promises';

import type { Refrain, Skeleton } from './schema.ts';

interface Row {
  source: string;
  style: 'em' | 'strong';
  target: string;
}

function row(value: unknown): Row {
  if (!value || typeof value !== 'object') throw new Error('expected an object');
  const record = value as Record<string, unknown>;
  const source = typeof record.source === 'string' ? record.source : '';
  if (!source) throw new Error('missing "source"');
  return {
    source,
    style: record.style === 'strong' ? 'strong' : 'em',
    target: typeof record.target === 'string' ? record.target.trim() : '',
  };
}

/** Accepts the JSONL `extract` writes, or a bare array of the same records. */
export function parseRefrains(source: string, targetLang: string): Refrain[] {
  const trimmed = source.trim();
  if (!trimmed) return [];
  let values: unknown[];
  if (trimmed.startsWith('[')) {
    values = JSON.parse(trimmed) as unknown[];
  } else {
    values = trimmed.split(/\r?\n/).flatMap((line, index) => {
      if (!line.trim()) return [];
      try {
        return [JSON.parse(line) as unknown];
      } catch (cause) {
        throw new Error(`refrains.jsonl line ${index + 1}: ${(cause as Error).message}`);
      }
    });
  }
  return values.map((value) => {
    const parsed = row(value);
    return {
      id: `${parsed.style}:${parsed.source}`,
      style: parsed.style,
      source: parsed.source,
      target: parsed.target ? { [targetLang]: parsed.target } : {},
      confirmed: parsed.target !== '',
    };
  });
}

export function formatRefrains(refrains: Refrain[], targetLang: string): string {
  return refrains
    .map((phrase) =>
      JSON.stringify({ source: phrase.source, style: phrase.style, target: phrase.target[targetLang] ?? '' }),
    )
    .join('\n') + (refrains.length > 0 ? '\n' : '');
}

/** Merges a loaded file with detected refrains, keeping its wording. */
export function mergeRefrains(detected: Refrain[], loaded: Refrain[]): Refrain[] {
  const byId = new Map(loaded.map((phrase) => [phrase.id, phrase]));
  const bySource = new Map(loaded.map((phrase) => [phrase.source, phrase]));
  return detected.map((phrase) => byId.get(phrase.id) ?? bySource.get(phrase.source) ?? phrase);
}

export async function readPhrases(path: string, targetLang: string): Promise<Refrain[]> {
  return parseRefrains(await readFile(path, 'utf8'), targetLang);
}

export async function writeRefrains(path: string, refrains: Refrain[], targetLang: string): Promise<void> {
  await writeFile(path, formatRefrains(refrains, targetLang), 'utf8');
}

/**
 * Emphasized strings the source repeats that punctuation cannot reproduce —
 * the table the translator fills in. A phrase that occurs once is not a
 * refrain; it stays a `manual` mark and is reported instead.
 */
export function detectRefrains(skeleton: Omit<Skeleton, 'stats'>): Refrain[] {
  const seen = new Map<string, Refrain>();
  for (const unit of skeleton.units) {
    for (const mark of unit.marks) {
      if (mark.rule !== 'manual') continue;
      const id = `${mark.style}:${mark.text}`;
      const found = seen.get(id);
      if (found) {
        found.occurrence = (found.occurrence ?? 1) + 1;
        continue;
      }
      seen.set(id, {
        id,
        style: mark.style,
        source: mark.text,
        target: {},
        confirmed: false,
        occurrence: 1,
      });
    }
  }
  return [...seen.values()].filter((phrase) => (phrase.occurrence ?? 0) > 1);
}
