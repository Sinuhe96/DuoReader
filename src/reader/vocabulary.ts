import type { VocabularyEntry, VocabularyStatus } from './types';

/** One row per status, in the order the sheet shows them. */
export const VOCABULARY_STATUSES: {
  id: VocabularyStatus;
  label: string;
  glyph: string;
}[] = [
  { id: 'new', label: 'New', glyph: '○' },
  { id: 'learning', label: 'Learning', glyph: '◐' },
  { id: 'exported', label: 'Exported', glyph: '●' },
  { id: 'known', label: 'Known', glyph: '✓' },
];

export type StatusFilter = 'all' | VocabularyStatus;

export interface LanguageGroup {
  sourceLang: string;
  targetLang: string;
  entries: VocabularyEntry[];
  /** Newest export in the group, for the pair card's meta line. */
  exportedAt?: number;
}

function groupKey(sourceLang: string, targetLang: string): string {
  return `${sourceLang}\u0000${targetLang}`;
}

/**
 * One group per language pair, largest first. A reader can hold books in
 * several pairs and a headword is only meaningful inside one: `Haus` in a
 * German book never shares a list, a dedupe key, or a deck with another
 * language. A pair whose languages could not be recovered is `und`.
 */
export function groupVocabulary(entries: VocabularyEntry[]): LanguageGroup[] {
  const groups = new Map<string, LanguageGroup>();
  for (const entry of entries) {
    const key = groupKey(entry.sourceLang, entry.targetLang);
    let group = groups.get(key);
    if (!group) {
      group = {
        sourceLang: entry.sourceLang,
        targetLang: entry.targetLang,
        entries: [],
      };
      groups.set(key, group);
    }
    group.entries.push(entry);
    if (entry.exportedAt && (!group.exportedAt || entry.exportedAt > group.exportedAt)) {
      group.exportedAt = entry.exportedAt;
    }
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      entries: [...group.entries].sort(
        (left, right) =>
          right.createdAt - left.createdAt || left.term.localeCompare(right.term),
      ),
    }))
    .sort(
      (left, right) =>
        right.entries.length - left.entries.length ||
        groupKey(left.sourceLang, left.targetLang).localeCompare(
          groupKey(right.sourceLang, right.targetLang),
        ),
    );
}

/** A book narrowed to one edition; `'all'` keeps every book in the deck. */
export type BookFilter = 'all' | string;

/**
 * Search matches the headword, the inflected form, the gloss, and the book,
 * so `house` finds `Haus` even when the gloss came from the edition. Case is
 * folded; diacritics are not, because a Vietnamese reader looking for `mèo`
 * does not mean `meo`. `book` narrows the deck to one edition: a pair can hold
 * two editions of the same work, and only one of them is the one being read.
 */
export function filterVocabulary(
  entries: VocabularyEntry[],
  query: string,
  status: StatusFilter,
  book: BookFilter = 'all',
): VocabularyEntry[] {
  const needle = query.trim().toLocaleLowerCase();
  return entries.filter((entry) => {
    if (book !== 'all' && entry.bookId !== book) return false;
    if (status !== 'all' && entry.status !== status) return false;
    if (needle.length === 0) return true;
    return [entry.term, entry.surface, entry.entry, entry.bookTitle].some((value) =>
      value.toLocaleLowerCase().includes(needle),
    );
  });
}

/** Counts for the status chips, over the group as narrowed by the search and the book. */
export function statusCounts(
  entries: VocabularyEntry[],
  query: string,
  book: BookFilter = 'all',
): Record<StatusFilter, number> {
  const counts: Record<StatusFilter, number> = {
    all: 0,
    new: 0,
    learning: 0,
    exported: 0,
    known: 0,
  };
  for (const entry of filterVocabulary(entries, query, 'all', book)) {
    counts.all += 1;
    counts[entry.status] += 1;
  }
  return counts;
}

/**
 * The books a deck holds words from, largest first, and only when there is more
 * than one: a single-book deck has nothing to filter, so the sheet stays short.
 * A book id is the deck's own scope, so two editions of one title never merge.
 */
export function deckBooks(entries: VocabularyEntry[]): { id: string; title: string; count: number }[] {
  const books = new Map<string, { id: string; title: string; count: number }>();
  for (const entry of entries) {
    const book = books.get(entry.bookId);
    if (book) book.count += 1;
    else books.set(entry.bookId, { id: entry.bookId, title: entry.bookTitle, count: 1 });
  }
  if (books.size < 2) return [];
  return [...books.values()].sort(
    (left, right) => right.count - left.count || left.title.localeCompare(right.title),
  );
}

/** The statuses the reader sets by hand; `exported` is the export's own mark. */
export const READER_STATUSES = VOCABULARY_STATUSES.filter(
  (status) => status.id !== 'exported',
);

/**
 * The identity of a card inside one deck: a language pair, a side, a headword,
 * and a part of speech. `term` is the confirmed base form when there is one,
 * so `Häuser` saved with `Haus` typed in the sheet collapses onto the card for
 * `Haus`. Case folds — a sentence-initial `haus` is the same word — but the
 * pair does not: the same spelling in another language is another deck. The
 * side counts too, because a deck holds captures from both languages and an
 * English `Gift` must not merge with a German one.
 */
export function vocabularyKey(entry: VocabularyEntry): string {
  return [
    entry.sourceLang,
    entry.targetLang,
    entry.side,
    entry.term.toLocaleLowerCase(),
    entry.pos ?? '',
  ].join('\u0000');
}

/**
 * The card a new save belongs to, if the deck already holds this headword.
 * Parts of speech never merge: an unknown `pos` matches only another unknown
 * one, because guessing would teach the wrong headword.
 */
export function findDuplicateVocabulary(
  entries: VocabularyEntry[],
  candidate: VocabularyEntry,
): VocabularyEntry | undefined {
  const key = vocabularyKey(candidate);
  return entries.find(
    (entry) => entry.id !== candidate.id && vocabularyKey(entry) === key,
  );
}

/**
 * Collapses a second save onto the card already in the deck. The newest
 * sentence becomes the card's context — that is where `Go to word` should
 * land — while everything the reader decided survives: the card id, its
 * status, tags, export date, and createdAt, plus a gloss or base form already
 * on it. Fill-only, so a second save never overwrites an edited gloss.
 */
export function mergeVocabularyEntry(
  existing: VocabularyEntry,
  candidate: VocabularyEntry,
): VocabularyEntry {
  const merged: VocabularyEntry = {
    ...existing,
    bookId: candidate.bookId,
    bookTitle: candidate.bookTitle,
    chapterLabel: candidate.chapterLabel,
    pairId: candidate.pairId,
    side: candidate.side,
    start: candidate.start,
    end: candidate.end,
    term: candidate.term,
    surface: candidate.surface,
    context: candidate.context,
    translation: candidate.translation,
  };
  if (!merged.entry && candidate.entry) {
    merged.entry = candidate.entry;
    merged.glossSource = candidate.glossSource;
    merged.glossId = candidate.glossId;
  }
  if (!merged.lemma && candidate.lemma) {
    merged.lemma = candidate.lemma;
    merged.lemmaSource = candidate.lemmaSource;
  }
  if (!merged.pos && candidate.pos) merged.pos = candidate.pos;
  return merged;
}

/** One glossary term about to become a card, straight off the edition's chapter. */
export interface GlossaryCandidate {
  pairId: string;
  side: 'source' | 'target';
  start: number;
  end: number;
  term: string;
  surface: string;
  context: string;
  translation: string;
  entry: string;
  glossId?: string;
}

/**
 * What an `Add N to Words` batch would write, decided before anything is
 * written. A term the deck already holds — same folded headword and side, in
 * this book or another edition of the pair — is skipped, and so is a second
 * occurrence of a term inside the same glossary. The count the button shows is
 * the number of cards that will actually appear, never the entry count.
 *
 * A batch has no part of speech: an edition glossary is a word list, and its
 * term is the headword the reader would have typed by hand, which is why only
 * a saved card with no `pos` can match it.
 */
export function planGlossaryBatch(
  candidates: GlossaryCandidate[],
  deck: VocabularyEntry[],
  sourceLang: string,
  targetLang: string,
): { add: GlossaryCandidate[]; skipped: number } {
  const seen = new Set(
    deck
      .filter((entry) => !entry.pos)
      .map(
        (entry) =>
          `${entry.sourceLang}\u0000${entry.targetLang}\u0000${entry.side}\u0000${entry.term.toLocaleLowerCase()}`,
      ),
  );
  const add: GlossaryCandidate[] = [];
  let skipped = 0;
  for (const candidate of candidates) {
    const key = `${sourceLang}\u0000${targetLang}\u0000${candidate.side}\u0000${candidate.term.toLocaleLowerCase()}`;
    if (seen.has(key)) {
      skipped += 1;
      continue;
    }
    seen.add(key);
    add.push(candidate);
  }
  return { add, skipped };
}

/** Human names for the pair card: `de` → `German`, `und` → `Unknown`. */
export function languageName(code: string): string {
  if (!code || code === 'und') return 'Unknown';
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

export function pairTitle(sourceLang: string, targetLang: string): string {
  return `${languageName(sourceLang)} → ${languageName(targetLang)}`;
}

export function pairCodes(sourceLang: string, targetLang: string): string {
  return `${sourceLang} → ${targetLang}`;
}

/** `YYYY-MM-DD` in the reader's local calendar. */
function localDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** `de-en-words-2026-11-25.csv`, in the reader's local calendar. */
export function vocabularyFileName(
  sourceLang: string,
  targetLang: string,
  date: Date,
): string {
  return `${sourceLang}-${targetLang}-words-${localDate(date)}.csv`;
}

function csvField(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/**
 * The Anki preset: a fixed field order the user maps once per deck. The
 * language pair is the deck, so it is the filename, not a column. Notes are
 * joined per pair by the caller. No BOM here; the download adds it.
 */
export function vocabularyCsv(
  entries: VocabularyEntry[],
  notes: Map<string, string> = new Map(),
): string {
  const header = [
    'Word',
    'Surface',
    'Context',
    'Translation',
    'Entry',
    'Book',
    'Chapter',
    'Created',
    'Note',
  ];
  const rows = entries.map((entry) =>
    [
      entry.term,
      entry.surface,
      entry.context,
      entry.translation,
      entry.entry,
      entry.bookTitle,
      entry.chapterLabel,
      localDate(new Date(entry.createdAt)),
      notes.get(`${entry.bookId}\u0000${entry.pairId}`) ?? '',
    ].map(csvField),
  );
  return [header, ...rows].map((row) => row.join(',')).join('\r\n') + '\r\n';
}
