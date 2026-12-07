import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  Annotation,
  Book,
  BookGloss,
  BookImage,
  BookStats,
  Chapter,
  ReaderSettings,
  ReadingDay,
  ReadingPosition,
  ReadingTime,
  VocabularyEntry,
  VocabularyStatus,
} from '../reader/types';
import { localDateKey } from '../reader/reading-time';
import { normalizeSettings, SETTINGS_KEY } from '../reader/settings';

const DB_NAME = 'duoreader';
const DB_VERSION = 7;

export interface LibraryBook {
  id: string;
  title: string;
  author: string;
  sourceLang: string;
  targetLang: string;
  stats: BookStats;
  warnings: string[];
  importedAt: number;
}

interface StoredContent {
  bookId: string;
  chapters: Chapter[];
}

// Safari does not reliably persist Blobs inside IndexedDB. Store bytes and
// rebuild the Blob on read. `blob` remains for records written by old builds.
interface StoredImage {
  bookId: string;
  imageId: string;
  mediaType: string;
  bytes?: ArrayBuffer;
  blob?: Blob;
}

interface StoredGlossary {
  bookId: string;
  entries: BookGloss[];
}

interface LinguetDB extends DBSchema {
  books: { key: string; value: LibraryBook };
  content: { key: string; value: StoredContent };
  images: {
    key: [string, string];
    value: StoredImage;
    indexes: { 'by-book': string };
  };
  positions: { key: string; value: ReadingPosition };
  reading: { key: string; value: ReadingTime };
  readingDays: { key: string; value: ReadingDay };
  settings: { key: string; value: ReaderSettings };
  annotations: {
    key: string;
    value: Annotation;
    indexes: {
      'by-book': string;
      'by-book-pair': [string, string];
      'by-book-chapter': [string, number];
    };
  };
  vocabulary: {
    key: string;
    value: VocabularyEntry;
    indexes: {
      'by-book': string;
      'by-book-pair': [string, string];
      'by-term': string;
      'by-status': string;
      'by-languages': [string, string];
    };
  };
  glossaries: { key: string; value: StoredGlossary };
}

let dbPromise: Promise<IDBPDatabase<LinguetDB>> | undefined;
let persistenceRequest: Promise<boolean> | undefined;

/**
 * Ask the browser to exempt this origin from storage eviction. Best effort:
 * WebKit decides heuristically, so a `false` result means "keep the ZIPs".
 * Memoized because the answer cannot change without a page reload.
 */
export function ensurePersistent(): Promise<boolean> {
  persistenceRequest ??= (async () => {
    const storage = navigator.storage;
    if (typeof storage?.persist !== 'function') return false;
    try {
      if (typeof storage.persisted === 'function' && (await storage.persisted())) {
        return true;
      }
      return await storage.persist();
    } catch {
      return false;
    }
  })();
  return persistenceRequest;
}

function database(): Promise<IDBPDatabase<LinguetDB>> {
  dbPromise ??= openDB<LinguetDB>(DB_NAME, DB_VERSION, {
    async upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        db.createObjectStore('books', { keyPath: 'id' });
        db.createObjectStore('content', { keyPath: 'bookId' });
        const images = db.createObjectStore('images', {
          keyPath: ['bookId', 'imageId'],
        });
        images.createIndex('by-book', 'bookId');
      }
      if (oldVersion < 2) {
        db.createObjectStore('positions', { keyPath: 'bookId' });
        db.createObjectStore('settings');
      }
      if (oldVersion < 3) {
        const annotations = db.createObjectStore('annotations', { keyPath: 'id' });
        annotations.createIndex('by-book', 'bookId');
        annotations.createIndex('by-book-pair', ['bookId', 'pairId']);
      }
      if (oldVersion < 4) {
        // Adding the chapter index needs a version bump; the store exists for
        // every version that reaches this block.
        tx.objectStore('annotations').createIndex('by-book-chapter', [
          'bookId',
          'chapterIndex',
        ]);
      }
      if (oldVersion < 5) {
        const vocabulary = db.createObjectStore('vocabulary', { keyPath: 'id' });
        vocabulary.createIndex('by-book', 'bookId');
        vocabulary.createIndex('by-book-pair', ['bookId', 'pairId']);
        vocabulary.createIndex('by-term', 'term');
        vocabulary.createIndex('by-status', 'status');
        db.createObjectStore('glossaries', { keyPath: 'bookId' });
      }
      if (oldVersion < 6) {
        // A saved word outlives its book, so its language pair must live on the
        // record: the Words screen groups and exports by it, and a deleted book
        // leaves nothing to look it up from. Backfill from the books that are
        // still here; a record whose book is already gone becomes `und` rather
        // than guessing a language from its headword.
        const vocabulary = tx.objectStore('vocabulary');
        vocabulary.createIndex('by-languages', ['sourceLang', 'targetLang']);
        const books = await tx.objectStore('books').getAll();
        const languages = new Map(books.map((book) => [book.id, book]));
        let cursor = await vocabulary.openCursor();
        while (cursor) {
          const record = cursor.value;
          if (!record.sourceLang || !record.targetLang) {
            const book = languages.get(record.bookId);
            await cursor.update({
              ...record,
              sourceLang: book?.sourceLang ?? 'und',
              targetLang: book?.targetLang ?? 'und',
            });
          }
          cursor = await cursor.continue();
        }
      }
      if (oldVersion < 7) {
        // One total per edition (deleted with the book) and one total per local
        // day (a reading log that survives deleting the book).
        db.createObjectStore('reading', { keyPath: 'bookId' });
        db.createObjectStore('readingDays', { keyPath: 'date' });
      }
    },
  }).catch((cause: unknown) => {
    // A transient failure must not poison every later call for this session.
    dbPromise = undefined;
    throw cause;
  });
  return dbPromise;
}

export async function closeDatabase(): Promise<void> {
  if (!dbPromise) return;
  const pending = dbPromise;
  dbPromise = undefined;
  try {
    (await pending).close();
  } catch {
    // A failed open has no connection to close.
  }
}

export async function saveBook(book: Book): Promise<void> {
  const storedImages = await Promise.all(
    Object.values(book.images).map(async (image) => ({
      bookId: book.id,
      imageId: image.id,
      mediaType: image.mediaType,
      bytes: await image.blob.arrayBuffer(),
    })),
  );

  const db = await database();
  const tx = db.transaction(
    ['books', 'content', 'images', 'glossaries'] as const,
    'readwrite',
  );
  const books = tx.objectStore('books');
  const existing = await books.get(book.id);
  const images = tx.objectStore('images');
  const imageKeys = await images.index('by-book').getAllKeys(book.id);
  for (const key of imageKeys) await images.delete(key);

  await books.put({
    id: book.id,
    title: book.title,
    author: book.author,
    sourceLang: book.sourceLang,
    targetLang: book.targetLang,
    stats: book.stats,
    warnings: book.warnings,
    importedAt: existing?.importedAt ?? Date.now(),
  });

  await tx.objectStore('content').put({
    bookId: book.id,
    chapters: book.chapters,
  });

  const imageStore = tx.objectStore('images');
  for (const image of storedImages) {
    await imageStore.put(image);
  }

  const glossaries = tx.objectStore('glossaries');
  if (book.glossary && book.glossary.length > 0) {
    await glossaries.put({ bookId: book.id, entries: book.glossary });
  } else {
    await glossaries.delete(book.id);
  }

  await tx.done;
}

export async function listBooks(): Promise<LibraryBook[]> {
  const db = await database();
  const books = await db.getAll('books');
  return books.sort((a, b) => b.importedAt - a.importedAt);
}

export async function loadBook(id: string): Promise<Book | null> {
  const db = await database();
  const tx = db.transaction(
    ['books', 'content', 'images', 'glossaries'] as const,
    'readonly',
  );
  const [meta, content, storedImages, glossary] = await Promise.all([
    tx.objectStore('books').get(id),
    tx.objectStore('content').get(id),
    tx.objectStore('images').index('by-book').getAll(id),
    tx.objectStore('glossaries').get(id),
  ]);
  await tx.done;

  if (!meta || !content) return null;

  const images: Record<string, BookImage> = {};
  for (const stored of storedImages) {
    const blob = stored.bytes
      ? new Blob([stored.bytes], { type: stored.mediaType })
      : stored.blob;
    if (!blob || blob.size === 0) continue;
    images[stored.imageId] = {
      id: stored.imageId,
      mediaType: stored.mediaType,
      blob,
    };
  }

  return {
    id: meta.id,
    title: meta.title,
    author: meta.author,
    sourceLang: meta.sourceLang,
    targetLang: meta.targetLang,
    chapters: content.chapters,
    images,
    stats: meta.stats,
    warnings: meta.warnings,
    ...(glossary && glossary.entries.length > 0 ? { glossary: glossary.entries } : {}),
  };
}

export async function getPosition(bookId: string): Promise<ReadingPosition | null> {
  const db = await database();
  return (await db.get('positions', bookId)) ?? null;
}

export async function listPositions(): Promise<ReadingPosition[]> {
  const db = await database();
  return db.getAll('positions');
}

export async function savePosition(position: ReadingPosition): Promise<void> {
  const db = await database();
  await db.put('positions', position);
}

export async function getReadingTime(bookId: string): Promise<ReadingTime | null> {
  const db = await database();
  return (await db.get('reading', bookId)) ?? null;
}

export async function listReadingTimes(): Promise<ReadingTime[]> {
  const db = await database();
  return db.getAll('reading');
}

export async function getReadingDay(date: string): Promise<ReadingDay | null> {
  const db = await database();
  return (await db.get('readingDays', date)) ?? null;
}

/**
 * Adds one committed session to its book and to the local day it ended on.
 * Both records change in one transaction, so the daily total can never lose a
 * session the per-book total counted.
 */
export async function addReadingTime(
  bookId: string,
  seconds: number,
  at = Date.now(),
): Promise<void> {
  const whole = Math.round(seconds);
  if (!Number.isFinite(whole) || whole <= 0) return;

  const db = await database();
  const tx = db.transaction(['reading', 'readingDays'], 'readwrite');
  const totals = tx.objectStore('reading');
  const total = await totals.get(bookId);
  await totals.put({
    bookId,
    seconds: (total?.seconds ?? 0) + whole,
    updatedAt: at,
  });
  const date = localDateKey(at);
  const days = tx.objectStore('readingDays');
  const day = await days.get(date);
  await days.put({ date, seconds: (day?.seconds ?? 0) + whole });
  await tx.done;
}

export async function loadSettings(): Promise<ReaderSettings> {
  const db = await database();
  return normalizeSettings(await db.get('settings', SETTINGS_KEY));
}

export async function saveSettings(settings: ReaderSettings): Promise<void> {
  const db = await database();
  await db.put('settings', settings, SETTINGS_KEY);
}

export async function listChapterAnnotations(
  bookId: string,
  chapterIndex: number,
): Promise<Annotation[]> {
  const db = await database();
  return db.getAllFromIndex('annotations', 'by-book-chapter', [bookId, chapterIndex]);
}

export async function saveAnnotation(annotation: Annotation): Promise<void> {
  const db = await database();
  await db.put('annotations', annotation);
}

export async function deleteAnnotation(id: string): Promise<void> {
  const db = await database();
  await db.delete('annotations', id);
}

/**
 * The record for one captured range, if the reader saved it before. The pair
 * index keeps this to a handful of records instead of the whole book.
 */
export async function findVocabularyEntry(
  bookId: string,
  pairId: string,
  side: 'source' | 'target',
  start: number,
  end: number,
): Promise<VocabularyEntry | undefined> {
  const db = await database();
  const entries = await db.getAllFromIndex('vocabulary', 'by-book-pair', [bookId, pairId]);
  return entries.find(
    (entry) => entry.side === side && entry.start === start && entry.end === end,
  );
}

/**
 * The saved range around a tap, so tapping a syllable inside a saved phrase
 * opens that phrase. An exact record wins; otherwise the longest containing
 * range does. A record that only overlaps (it starts inside the tap) never
 * expands the reader's choice.
 */
export async function findVocabularyEntryAt(
  bookId: string,
  pairId: string,
  side: 'source' | 'target',
  start: number,
  end: number,
): Promise<VocabularyEntry | undefined> {
  const db = await database();
  const entries = await db.getAllFromIndex('vocabulary', 'by-book-pair', [bookId, pairId]);
  const containing = entries.filter(
    (entry) =>
      entry.side === side && entry.start <= start && entry.end >= end,
  );
  const exact = containing.find((entry) => entry.start === start && entry.end === end);
  if (exact) return exact;
  containing.sort((left, right) => right.end - right.start - (left.end - left.start));
  return containing[0];
}

export async function saveVocabularyEntry(entry: VocabularyEntry): Promise<void> {
  const db = await database();
  await db.put('vocabulary', entry);
}

/**
 * The glossary batch: one transaction for the whole deck promotion, so a batch
 * is all-or-nothing and never leaves half a glossary in the list.
 */
export async function saveVocabularyEntries(entries: VocabularyEntry[]): Promise<void> {
  if (entries.length === 0) return;
  const db = await database();
  const tx = db.transaction('vocabulary', 'readwrite');
  const store = tx.objectStore('vocabulary');
  for (const entry of entries) await store.put(entry);
  await tx.done;
}

/** Every saved word, for the Words screen's grouping. */
export async function listVocabulary(): Promise<VocabularyEntry[]> {
  const db = await database();
  return db.getAll('vocabulary');
}

/**
 * One deck: the rows of a single language pair. Save-time dedupe reads this
 * instead of the whole store, so a second occurrence costs one indexed query.
 */
export async function listVocabularyForPair(
  sourceLang: string,
  targetLang: string,
): Promise<VocabularyEntry[]> {
  const db = await database();
  return db.getAllFromIndex('vocabulary', 'by-languages', [sourceLang, targetLang]);
}

/**
 * The reader's own judgement — `new`, `learning`, or `known`. `exportedAt`
 * stays: a later choice must not erase the deck's export trail.
 */
export async function saveVocabularyStatus(
  id: string,
  status: VocabularyStatus,
): Promise<void> {
  const db = await database();
  const entry = await db.get('vocabulary', id);
  if (!entry) return;
  await db.put('vocabulary', { ...entry, status });
}

/**
 * Record that a word went into an Anki export. `known` is the reader's own
 * judgement and survives; everything else becomes `exported`.
 */
export async function markVocabularyExported(
  ids: string[],
  exportedAt: number,
): Promise<void> {
  if (ids.length === 0) return;
  const db = await database();
  const tx = db.transaction('vocabulary', 'readwrite');
  const store = tx.objectStore('vocabulary');
  for (const id of ids) {
    const entry = await store.get(id);
    if (!entry) continue;
    await store.put({
      ...entry,
      status: entry.status === 'known' ? 'known' : 'exported',
      exportedAt,
    });
  }
  await tx.done;
}

/**
 * A book's notes, across chapters: the CSV export joins them to a word by
 * pair id, and `listChapterAnnotations` cannot answer that one query.
 */
export async function listBookAnnotations(bookId: string): Promise<Annotation[]> {
  const db = await database();
  return db.getAllFromIndex('annotations', 'by-book', bookId);
}

/** One pair's marks and note; the Words sheet reads only the opened word. */
export async function listPairAnnotations(
  bookId: string,
  pairId: string,
): Promise<Annotation[]> {
  const db = await database();
  return db.getAllFromIndex('annotations', 'by-book-pair', [bookId, pairId]);
}

export async function deleteBook(id: string): Promise<void> {
  const db = await database();
  const tx = db.transaction(
    [
      'books',
      'content',
      'images',
      'positions',
      'reading',
      'annotations',
      'glossaries',
    ] as const,
    'readwrite',
  );
  const images = tx.objectStore('images');
  const imageKeys = await images.index('by-book').getAllKeys(id);
  for (const key of imageKeys) await images.delete(key);
  const annotations = tx.objectStore('annotations');
  const annotationKeys = await annotations.index('by-book').getAllKeys(id);
  for (const key of annotationKeys) await annotations.delete(key);
  await tx.objectStore('glossaries').delete(id);
  await tx.objectStore('content').delete(id);
  await tx.objectStore('books').delete(id);
  await tx.objectStore('positions').delete(id);
  // The day's total is a reading log, not a fact about this edition, so it
  // stays after the book is gone.
  await tx.objectStore('reading').delete(id);
  await tx.done;
}
