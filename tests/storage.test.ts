import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as library from '../src/storage/library';
import { localDateKey } from '../src/reader/reading-time';
import type {
  Annotation,
  Book,
  Chapter,
  ReadingPosition,
  VocabularyEntry,
} from '../src/reader/types';

const DB_NAME = 'duoreader';

const chapter: Chapter = {
  index: 0,
  path: 'OEBPS/c1.xhtml',
  label: 'Chapter 1',
  pairCount: 2,
  blocks: [
    {
      type: 'pairs',
      pairs: [
        { id: 'p1', bid: 'b1', source: 'Hallo.', target: 'Hello.' },
        { id: 'p2', bid: 'b2', source: 'Welt.', target: 'World.' },
      ],
    },
  ],
};

const book: Book = {
  id: 'book-1',
  title: 'Test Book',
  author: 'Test Author',
  sourceLang: 'de',
  targetLang: 'en',
  chapters: [chapter],
  images: {
    'OEBPS/cover.png': {
      id: 'OEBPS/cover.png',
      mediaType: 'image/png',
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
    },
  },
  stats: {
    documents: 1,
    pairs: 2,
    imageBlocks: 1,
    images: 1,
    textOnlyBlocks: 0,
  },
  warnings: [],
  glossary: [
    {
      id: 'g1',
      pairId: 'p1',
      side: 'source',
      start: 0,
      end: 5,
      term: 'Hallo',
      gloss: 'hello',
    },
  ],
};

const position: ReadingPosition = {
  bookId: book.id,
  chapterIndex: 0,
  pairId: 'p2',
  progress: 1,
  updatedAt: 123,
};

const annotation: Annotation = {
  id: 'annotation-1',
  bookId: book.id,
  chapterIndex: 0,
  pairId: 'p1',
  side: 'source',
  start: 0,
  end: 6,
  text: 'Hallo.',
  kind: 'sentence',
  color: 'yellow',
  createdAt: 10,
  updatedAt: 10,
};

const vocabulary: VocabularyEntry = {
  id: 'vocabulary-1',
  bookId: book.id,
  bookTitle: book.title,
  sourceLang: 'de',
  targetLang: 'en',
  chapterLabel: chapter.label,
  pairId: 'p1',
  side: 'source',
  start: 0,
  end: 5,
  term: 'Hallo',
  surface: 'Hallo',
  context: 'Hallo.',
  translation: 'Hello.',
  entry: 'hello',
  glossSource: 'book',
  glossId: 'g1',
  status: 'new',
  tags: [],
  createdAt: 20,
};

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('IndexedDB delete was blocked.'));
  });
}

function openV1(): Promise<IDBDatabase> {
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = indexedDB.open(DB_NAME, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore('books', { keyPath: 'id' });
    db.createObjectStore('content', { keyPath: 'bookId' });
    const images = db.createObjectStore('images', {
      keyPath: ['bookId', 'imageId'],
    });
    images.createIndex('by-book', 'bookId');
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  return promise;
}

function openV2(): Promise<IDBDatabase> {
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = indexedDB.open(DB_NAME, 2);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore('books', { keyPath: 'id' });
    db.createObjectStore('content', { keyPath: 'bookId' });
    const images = db.createObjectStore('images', {
      keyPath: ['bookId', 'imageId'],
    });
    images.createIndex('by-book', 'bookId');
    db.createObjectStore('positions', { keyPath: 'bookId' });
    db.createObjectStore('settings');
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  return promise;
}

function openV3(): Promise<IDBDatabase> {
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = indexedDB.open(DB_NAME, 3);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore('books', { keyPath: 'id' });
    db.createObjectStore('content', { keyPath: 'bookId' });
    const images = db.createObjectStore('images', {
      keyPath: ['bookId', 'imageId'],
    });
    images.createIndex('by-book', 'bookId');
    db.createObjectStore('positions', { keyPath: 'bookId' });
    db.createObjectStore('settings');
    const annotations = db.createObjectStore('annotations', { keyPath: 'id' });
    annotations.createIndex('by-book', 'bookId');
    annotations.createIndex('by-book-pair', ['bookId', 'pairId']);
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  return promise;
}

function openV4(): Promise<IDBDatabase> {
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = indexedDB.open(DB_NAME, 4);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore('books', { keyPath: 'id' });
    db.createObjectStore('content', { keyPath: 'bookId' });
    const images = db.createObjectStore('images', {
      keyPath: ['bookId', 'imageId'],
    });
    images.createIndex('by-book', 'bookId');
    db.createObjectStore('positions', { keyPath: 'bookId' });
    db.createObjectStore('settings');
    const annotations = db.createObjectStore('annotations', { keyPath: 'id' });
    annotations.createIndex('by-book', 'bookId');
    annotations.createIndex('by-book-pair', ['bookId', 'pairId']);
    annotations.createIndex('by-book-chapter', ['bookId', 'chapterIndex']);
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  return promise;
}

function openV5(): Promise<IDBDatabase> {
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = indexedDB.open(DB_NAME, 5);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore('books', { keyPath: 'id' });
    db.createObjectStore('content', { keyPath: 'bookId' });
    const images = db.createObjectStore('images', {
      keyPath: ['bookId', 'imageId'],
    });
    images.createIndex('by-book', 'bookId');
    db.createObjectStore('positions', { keyPath: 'bookId' });
    db.createObjectStore('settings');
    const annotations = db.createObjectStore('annotations', { keyPath: 'id' });
    annotations.createIndex('by-book', 'bookId');
    annotations.createIndex('by-book-pair', ['bookId', 'pairId']);
    annotations.createIndex('by-book-chapter', ['bookId', 'chapterIndex']);
    const vocabulary = db.createObjectStore('vocabulary', { keyPath: 'id' });
    vocabulary.createIndex('by-book', 'bookId');
    vocabulary.createIndex('by-book-pair', ['bookId', 'pairId']);
    vocabulary.createIndex('by-term', 'term');
    vocabulary.createIndex('by-status', 'status');
    db.createObjectStore('glossaries', { keyPath: 'bookId' });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  return promise;
}

function vocabularyByLanguages(
  sourceLang: string,
  targetLang: string,
): Promise<VocabularyEntry[]> {
  const { promise, resolve, reject } = Promise.withResolvers<VocabularyEntry[]>();
  const open = indexedDB.open(DB_NAME);
  open.onsuccess = () => {
    const conn = open.result;
    const request = conn
      .transaction('vocabulary', 'readonly')
      .objectStore('vocabulary')
      .index('by-languages')
      .getAll([sourceLang, targetLang]);
    request.onsuccess = () => {
      conn.close();
      resolve(request.result as VocabularyEntry[]);
    };
    request.onerror = () => {
      conn.close();
      reject(request.error);
    };
  };
  open.onerror = () => reject(open.error);
  return promise;
}

function countImages(bookId: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('images', 'readonly');
      const keys = tx.objectStore('images').index('by-book').getAllKeys(bookId);
      keys.onsuccess = () => {
        db.close();
        resolve(keys.result.length);
      };
      keys.onerror = () => {
        db.close();
        reject(keys.error);
      };
    };
    request.onerror = () => reject(request.error);
  });
}

beforeEach(async () => {
  await library.closeDatabase();
  await deleteDatabase();
});

afterEach(async () => {
  await library.closeDatabase();
  await deleteDatabase();
});

describe('library storage', () => {
  it('round-trips books, images, positions, and settings', async () => {
    await library.saveBook(book);

    const shelf = await library.listBooks();
    expect(shelf).toHaveLength(1);
    expect(shelf[0]).toMatchObject({
      id: book.id,
      title: book.title,
      author: book.author,
      stats: book.stats,
    });

    const loaded = await library.loadBook(book.id);
    expect(loaded?.chapters).toEqual(book.chapters);
    expect(loaded?.glossary).toEqual(book.glossary);
    expect(loaded?.images['OEBPS/cover.png']?.blob.size).toBe(3);
    expect(loaded?.images['OEBPS/cover.png']?.mediaType).toBe('image/png');

    await library.savePosition(position);
    expect(await library.getPosition(book.id)).toEqual(position);

    await library.saveSettings({
      fontSize: 22,
      lineHeight: 1.7,
      theme: 'dark',
      fontFamily: 'georgia',
      displayMode: 'paragraph',
      languages: 'target',
      languageOrder: 'target-first',
      ipaPinyin: 'sentence',
      diagnostics: 'detailed',
    });
    expect(await library.loadSettings()).toEqual({
      fontSize: 22,
      lineHeight: 1.7,
      theme: 'dark',
      fontFamily: 'georgia',
      displayMode: 'paragraph',
      languages: 'target',
      languageOrder: 'target-first',
      ipaPinyin: 'sentence',
      diagnostics: 'detailed',
    });
  });

  it('accumulates reading time per book and per local day', async () => {
    await library.saveBook(book);
    const morning = new Date(2026, 10, 29, 9, 0).getTime();
    const evening = new Date(2026, 10, 29, 21, 0).getTime();
    const nextDay = new Date(2026, 10, 30, 8, 0).getTime();

    await library.addReadingTime(book.id, 60, morning);
    await library.addReadingTime(book.id, 120, evening);
    await library.addReadingTime('other-book', 300, evening);
    await library.addReadingTime(book.id, 30, nextDay);

    expect((await library.getReadingTime(book.id))?.seconds).toBe(210);
    expect(
      (await library.listReadingTimes()).map((row) => row.bookId).sort(),
    ).toEqual([book.id, 'other-book'].sort());
    expect((await library.getReadingDay(localDateKey(evening)))?.seconds).toBe(480);
    expect((await library.getReadingDay(localDateKey(nextDay)))?.seconds).toBe(30);
  });

  it('forgets a deleted book’s total but keeps the day’s reading log', async () => {
    await library.saveBook(book);
    const at = new Date(2026, 10, 29, 20, 0).getTime();
    await library.addReadingTime(book.id, 180, at);

    await library.deleteBook(book.id);

    expect(await library.getReadingTime(book.id)).toBeNull();
    expect((await library.getReadingDay(localDateKey(at)))?.seconds).toBe(180);
  });

  it('round-trips annotations per book', async () => {
    await library.saveAnnotation(annotation);
    await library.saveAnnotation({ ...annotation, id: 'annotation-2', bookId: 'other' });

    expect(await library.listChapterAnnotations(book.id, 0)).toEqual([annotation]);

    await library.deleteAnnotation(annotation.id);
    expect(await library.listChapterAnnotations(book.id, 0)).toEqual([]);
  });

  it('reads one pair’s annotations for the word card', async () => {
    await library.saveAnnotation(annotation);
    await library.saveAnnotation({ ...annotation, id: 'annotation-2' });
    await library.saveAnnotation({ ...annotation, id: 'annotation-3', pairId: 'p2' });
    await library.saveAnnotation({ ...annotation, id: 'annotation-4', bookId: 'other' });

    const found = await library.listPairAnnotations(book.id, 'p1');
    expect(found.map((item) => item.id)).toEqual(['annotation-1', 'annotation-2']);
  });

  it('loads only the requested chapter, not the whole book', async () => {
    const second = { ...annotation, id: 'annotation-2', chapterIndex: 1 };
    const otherBook = { ...annotation, id: 'annotation-3', bookId: 'other' };
    await library.saveAnnotation(annotation);
    await library.saveAnnotation(second);
    await library.saveAnnotation(otherBook);

    expect(await library.listChapterAnnotations(book.id, 0)).toEqual([annotation]);
    expect(await library.listChapterAnnotations(book.id, 1)).toEqual([second]);
    expect(await library.listChapterAnnotations(book.id, 2)).toEqual([]);
  });

  it('finds a vocabulary record by its captured range, not the whole book', async () => {
    await library.saveVocabularyEntry(vocabulary);
    await library.saveVocabularyEntry({
      ...vocabulary,
      id: 'vocabulary-2',
      start: 2,
      end: 6,
    });
    await library.saveVocabularyEntry({
      ...vocabulary,
      id: 'vocabulary-3',
      bookId: 'other',
    });

    expect(
      await library.findVocabularyEntry(book.id, 'p1', 'source', 0, 5),
    ).toEqual(vocabulary);
    expect(
      await library.findVocabularyEntry(book.id, 'p1', 'source', 1, 5),
    ).toBeUndefined();
    expect(
      await library.findVocabularyEntry(book.id, 'p1', 'target', 0, 5),
    ).toBeUndefined();
  });

  it('finds a saved phrase containing a tapped syllable', async () => {
    await library.saveVocabularyEntry(vocabulary);
    await library.saveVocabularyEntry({
      ...vocabulary,
      id: 'vocabulary-phrase',
      start: 0,
      end: 14,
    });

    expect(
      (await library.findVocabularyEntryAt(book.id, 'p1', 'source', 0, 5))?.id,
    ).toBe('vocabulary-1');
    expect(
      (await library.findVocabularyEntryAt(book.id, 'p1', 'source', 2, 4))?.id,
    ).toBe('vocabulary-phrase');
    expect(
      (await library.findVocabularyEntryAt(book.id, 'p1', 'source', 6, 7))?.id,
    ).toBe('vocabulary-phrase');
    expect(
      await library.findVocabularyEntryAt(book.id, 'p1', 'source', 20, 25),
    ).toBeUndefined();
  });

  it('reads one deck by its language pair, and writes the reader’s status', async () => {
    await library.saveVocabularyEntry(vocabulary);
    await library.saveVocabularyEntry({
      ...vocabulary,
      id: 'vocabulary-vi',
      sourceLang: 'vi',
      targetLang: 'en',
    });

    expect((await library.listVocabularyForPair('de', 'en')).map((row) => row.id)).toEqual([
      'vocabulary-1',
    ]);
    expect(await library.listVocabularyForPair('vi', 'en')).toHaveLength(1);
    expect(await library.listVocabularyForPair('de', 'fr')).toEqual([]);

    await library.saveVocabularyStatus('vocabulary-1', 'known');
    expect(await library.listVocabularyForPair('de', 'en')).toMatchObject([
      { id: 'vocabulary-1', status: 'known' },
    ]);
    // An unknown id is a no-op, not a crash.
    await library.saveVocabularyStatus('missing', 'known');
  });

  it('keeps the export date when the reader changes a status', async () => {
    await library.saveVocabularyEntry(vocabulary);
    await library.markVocabularyExported(['vocabulary-1'], 777);
    await library.saveVocabularyStatus('vocabulary-1', 'learning');

    expect((await library.listVocabulary())[0]).toMatchObject({
      status: 'learning',
      exportedAt: 777,
    });
  });

  it('writes a glossary batch in one transaction', async () => {
    await library.saveVocabularyEntries([
      vocabulary,
      { ...vocabulary, id: 'vocabulary-2', term: 'Welt', pairId: 'p2' },
    ]);
    expect((await library.listVocabulary()).map((row) => row.id).sort()).toEqual([
      'vocabulary-1',
      'vocabulary-2',
    ]);
    // An empty batch is a no-op, not an empty transaction.
    await library.saveVocabularyEntries([]);
    expect(await library.listVocabulary()).toHaveLength(2);
  });

  it('marks an exported word but keeps the reader’s known state', async () => {
    await library.saveVocabularyEntry(vocabulary);
    await library.saveVocabularyEntry({
      ...vocabulary,
      id: 'vocabulary-2',
      status: 'known',
    });

    expect((await library.listVocabulary()).map((entry) => entry.id).sort()).toEqual([
      'vocabulary-1',
      'vocabulary-2',
    ]);

    await library.markVocabularyExported(['vocabulary-1', 'vocabulary-2'], 777);
    const rows = new Map((await library.listVocabulary()).map((entry) => [entry.id, entry]));
    expect(rows.get('vocabulary-1')).toMatchObject({ status: 'exported', exportedAt: 777 });
    expect(rows.get('vocabulary-2')).toMatchObject({ status: 'known', exportedAt: 777 });
  });

  it('reads a book’s notes across chapters for the export', async () => {
    await library.saveAnnotation(annotation);
    await library.saveAnnotation({
      ...annotation,
      id: 'annotation-2',
      chapterIndex: 3,
      kind: 'note',
      note: 'Keep the case.',
    });
    await library.saveAnnotation({ ...annotation, id: 'annotation-other', bookId: 'other' });

    expect(
      (await library.listBookAnnotations(book.id)).map((row) => row.id).sort(),
    ).toEqual(['annotation-1', 'annotation-2']);
  });

  it('keeps vocabulary when its book is deleted, and drops the glossary', async () => {
    await library.saveBook(book);
    await library.saveVocabularyEntry(vocabulary);

    await library.deleteBook(book.id);

    expect(await library.loadBook(book.id)).toBeNull();
    expect(
      await library.findVocabularyEntry(book.id, 'p1', 'source', 0, 5),
    ).toEqual(vocabulary);
    expect(await library.listChapterAnnotations(book.id, 0)).toEqual([]);
  });

  it('keeps annotations on re-import and removes them with the book', async () => {
    await library.saveBook(book);
    await library.saveAnnotation(annotation);
    await library.saveBook(book);
    expect(await library.listChapterAnnotations(book.id, 0)).toEqual([annotation]);

    await library.deleteBook(book.id);
    expect(await library.listChapterAnnotations(book.id, 0)).toEqual([]);
  });

  it('deletes the image records together with the book', async () => {
    await library.saveBook(book);
    await library.savePosition(position);
    await library.saveAnnotation(annotation);

    await library.deleteBook(book.id);

    expect(await library.listBooks()).toEqual([]);
    expect(await library.loadBook(book.id)).toBeNull();
    expect(await library.getPosition(book.id)).toBeNull();
    expect(await library.listChapterAnnotations(book.id, 0)).toEqual([]);
    expect(await countImages(book.id)).toBe(0);
  });

  it('keeps a v1 library while upgrading to the current stores', async () => {
    const db = await openV1();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['books', 'content', 'images'], 'readwrite');
      tx.objectStore('books').put({
        id: 'legacy',
        title: 'Legacy Book',
        author: 'Legacy Author',
        sourceLang: 'de',
        targetLang: 'en',
        stats: book.stats,
        warnings: [],
        importedAt: 456,
      });
      tx.objectStore('content').put({ bookId: 'legacy', chapters: [chapter] });
      tx.objectStore('images').put({
        bookId: 'legacy',
        imageId: 'OEBPS/cover.png',
        mediaType: 'image/png',
        bytes: new Uint8Array([4, 5, 6]).buffer,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();

    const shelf = await library.listBooks();
    expect(shelf).toHaveLength(1);
    expect(shelf[0].id).toBe('legacy');
    expect(shelf[0].importedAt).toBe(456);

    const loaded = await library.loadBook('legacy');
    expect(loaded?.chapters).toEqual([chapter]);
    expect(loaded?.images['OEBPS/cover.png']?.blob.size).toBe(3);

    expect(await library.getPosition('legacy')).toBeNull();
    await library.savePosition({ ...position, bookId: 'legacy' });
    expect((await library.getPosition('legacy'))?.pairId).toBe('p2');
    expect(await library.loadSettings()).toEqual({
      fontSize: 18,
      lineHeight: 1.5,
      theme: 'system',
      fontFamily: 'new-york',
      displayMode: 'sentence',
      languages: 'both',
      languageOrder: 'source-first',
      ipaPinyin: 'off',
      diagnostics: 'basic',
    });
    expect(await library.listChapterAnnotations('legacy', 0)).toEqual([]);
  });

  it('keeps a v2 library while adding the annotation store', async () => {
    const db = await openV2();
    const { promise: written, resolve: done, reject: failed } =
      Promise.withResolvers<void>();
    const tx = db.transaction(
      ['books', 'content', 'positions', 'settings'],
      'readwrite',
    );
    tx.objectStore('books').put({
      id: 'legacy',
      title: 'Legacy Book',
      author: 'Legacy Author',
      sourceLang: 'de',
      targetLang: 'en',
      stats: book.stats,
      warnings: [],
      importedAt: 456,
    });
    tx.objectStore('content').put({ bookId: 'legacy', chapters: [chapter] });
    tx.objectStore('positions').put({ ...position, bookId: 'legacy' });
    tx.objectStore('settings').put({ fontSize: 22 }, 'reader');
    tx.oncomplete = () => done();
    tx.onerror = () => failed(tx.error);
    await written;
    db.close();

    const legacyAnnotation: Annotation = {
      ...annotation,
      id: 'annotation-legacy',
      bookId: 'legacy',
    };
    expect(await library.listChapterAnnotations('legacy', 0)).toEqual([]);
    await library.saveAnnotation(legacyAnnotation);
    expect(await library.listChapterAnnotations('legacy', 0)).toEqual([legacyAnnotation]);
    expect((await library.getPosition('legacy'))?.pairId).toBe('p2');
    expect((await library.loadSettings()).fontSize).toBe(22);
  });

  it('keeps a v3 annotation while adding the chapter index', async () => {
    const db = await openV3();
    const legacyAnnotation: Annotation = {
      ...annotation,
      id: 'annotation-legacy',
      bookId: 'legacy',
      chapterIndex: 2,
    };
    const { promise: written, resolve: done, reject: failed } =
      Promise.withResolvers<void>();
    const tx = db.transaction('annotations', 'readwrite');
    tx.objectStore('annotations').put(legacyAnnotation);
    tx.oncomplete = () => done();
    tx.onerror = () => failed(tx.error);
    await written;
    db.close();

    expect(await library.listChapterAnnotations('legacy', 2)).toEqual([legacyAnnotation]);
    expect(await library.listChapterAnnotations('legacy', 0)).toEqual([]);
  });

  it('keeps v4 annotations while adding vocabulary and glossaries', async () => {
    const db = await openV4();
    const legacyAnnotation: Annotation = {
      ...annotation,
      id: 'annotation-legacy',
      bookId: 'legacy',
      chapterIndex: 1,
    };
    const { promise: written, resolve: done, reject: failed } =
      Promise.withResolvers<void>();
    const tx = db.transaction('annotations', 'readwrite');
    tx.objectStore('annotations').put(legacyAnnotation);
    tx.oncomplete = () => done();
    tx.onerror = () => failed(tx.error);
    await written;
    db.close();

    expect(await library.listChapterAnnotations('legacy', 1)).toEqual([legacyAnnotation]);

    await library.saveVocabularyEntry({ ...vocabulary, bookId: 'legacy' });
    expect(
      await library.findVocabularyEntry('legacy', 'p1', 'source', 0, 5),
    ).toMatchObject({ id: 'vocabulary-1', bookId: 'legacy' });

    await library.saveBook({ ...book, id: 'legacy' });
    expect((await library.loadBook('legacy'))?.glossary).toEqual(book.glossary);
  });

  it('keeps v5 vocabulary while attaching its language pair', async () => {
    const db = await openV5();
    const legacy: Partial<VocabularyEntry> = { ...vocabulary, bookId: 'legacy' };
    delete legacy.sourceLang;
    delete legacy.targetLang;
    const orphan: Partial<VocabularyEntry> = { ...legacy, id: 'vocabulary-orphan', bookId: 'gone', pairId: 'p9' };
    const { promise: written, resolve: done, reject: failed } =
      Promise.withResolvers<void>();
    const tx = db.transaction(['books', 'vocabulary'], 'readwrite');
    tx.objectStore('books').put({
      id: 'legacy',
      title: 'Legacy Book',
      author: 'Legacy Author',
      sourceLang: 'de',
      targetLang: 'en',
      stats: book.stats,
      warnings: [],
      importedAt: 456,
    });
    tx.objectStore('vocabulary').put(legacy);
    tx.objectStore('vocabulary').put(orphan);
    tx.oncomplete = () => done();
    tx.onerror = () => failed(tx.error);
    await written;
    db.close();

    expect(
      await library.findVocabularyEntry('legacy', 'p1', 'source', 0, 5),
    ).toMatchObject({ sourceLang: 'de', targetLang: 'en' });
    // A word whose book was deleted cannot recover its pair; it groups under
    // `und` instead of borrowing another book's languages.
    expect(
      await library.findVocabularyEntry('gone', 'p9', 'source', 0, 5),
    ).toMatchObject({ sourceLang: 'und', targetLang: 'und' });

    const grouped = await vocabularyByLanguages('de', 'en');
    expect(grouped.map((entry) => entry.id)).toEqual(['vocabulary-1']);
  });
});
