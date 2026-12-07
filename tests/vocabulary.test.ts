import { describe, expect, it } from 'vitest';
import type { VocabularyEntry } from '../src/reader/types';
import {
  deckBooks,
  findDuplicateVocabulary,
  filterVocabulary,
  groupVocabulary,
  mergeVocabularyEntry,
  pairTitle,
  planGlossaryBatch,
  statusCounts,
  vocabularyCsv,
  vocabularyFileName,
  vocabularyKey,
  type GlossaryCandidate,
} from '../src/reader/vocabulary';

function entry(overrides: Partial<VocabularyEntry> = {}): VocabularyEntry {
  return {
    id: 'w1',
    bookId: 'book-de',
    bookTitle: 'Das Haus am Meer',
    sourceLang: 'de',
    targetLang: 'en',
    chapterLabel: 'Kap. 2',
    pairId: 'p1',
    side: 'source',
    start: 0,
    end: 4,
    term: 'Haus',
    surface: 'Haus',
    context: 'Das Haus am Meer.',
    translation: 'The house by the sea.',
    entry: 'house',
    status: 'new',
    tags: [],
    createdAt: new Date(2026, 10, 18, 12).getTime(),
    ...overrides,
  };
}

describe('vocabulary groups', () => {
  it('separates pairs and orders the largest group first', () => {
    const groups = groupVocabulary([
      entry(),
      entry({ id: 'w2', pairId: 'p2' }),
      entry({
        id: 'w3',
        bookId: 'book-vi',
        bookTitle: 'Chú mèo dạy hải âu bay',
        sourceLang: 'vi',
        targetLang: 'en',
        term: 'mèo',
        entry: 'cat',
      }),
      entry({
        id: 'w4',
        bookId: 'book-old',
        sourceLang: 'und',
        targetLang: 'und',
        term: 'orphan',
      }),
    ]);

    expect(groups.map((group) => group.entries.length)).toEqual([2, 1, 1]);
    expect(groups[0]).toMatchObject({ sourceLang: 'de', targetLang: 'en' });
    expect(groups.map((group) => group.sourceLang)).toContain('und');
  });

  it('lists the newest word first inside a pair', () => {
    const groups = groupVocabulary([
      entry({ id: 'old', createdAt: 10 }),
      entry({ id: 'new', createdAt: 20 }),
    ]);
    expect(groups[0].entries.map((row) => row.id)).toEqual(['new', 'old']);
  });

  it('keeps the newest export timestamp for the pair card', () => {
    const groups = groupVocabulary([
      entry({ exportedAt: 100 }),
      entry({ id: 'w2', exportedAt: 300 }),
      entry({ id: 'w3', exportedAt: 200 }),
    ]);
    expect(groups[0].exportedAt).toBe(300);
  });

  it('names a pair and an unknown language for the card', () => {
    expect(pairTitle('de', 'en')).toBe('German → English');
    expect(pairTitle('und', 'und')).toBe('Unknown → Unknown');
  });
});

describe('vocabulary search and status', () => {
  it('searches the surface, the gloss, and the book, not just the headword', () => {
    const entries = [
      entry(),
      entry({ id: 'w2', term: 'Häuser', surface: 'Häuser', entry: '', bookTitle: 'Ein anderes Buch' }),
      entry({ id: 'w3', term: 'verfluchen', surface: 'verfluchen', entry: 'to curse', bookTitle: 'Noch ein Buch' }),
      entry({ id: 'w4', term: 'Möwe', surface: 'Möwe', bookTitle: 'Ein anderes Buch', entry: '' }),
    ];

    expect(filterVocabulary(entries, 'house', 'all').map((row) => row.id)).toEqual(['w1']);
    expect(filterVocabulary(entries, 'häu', 'all').map((row) => row.id)).toEqual(['w2']);
    expect(filterVocabulary(entries, 'curse', 'all').map((row) => row.id)).toEqual(['w3']);
    expect(filterVocabulary(entries, 'anderes', 'all').map((row) => row.id)).toEqual([
      'w2',
      'w4',
    ]);
    expect(filterVocabulary(entries, 'HAUS', 'all').map((row) => row.id)).toEqual(['w1']);
  });

  it('counts statuses over the search result', () => {
    const entries = [
      entry(),
      entry({ id: 'w2', status: 'learning' }),
      entry({ id: 'w3', status: 'exported' }),
      entry({ id: 'w4', term: 'Möwe', status: 'known' }),
    ];

    expect(statusCounts(entries, '')).toEqual({
      all: 4,
      new: 1,
      learning: 1,
      exported: 1,
      known: 1,
    });
    expect(statusCounts(entries, 'mö').all).toBe(1);
    expect(filterVocabulary(entries, '', 'exported').map((row) => row.id)).toEqual(['w3']);
  });
});

describe('one card per headword in a deck', () => {
  it('keys a card by pair, folded headword, and part of speech', () => {
    expect(vocabularyKey(entry())).toBe(vocabularyKey(entry({ surface: 'haus' })));
    expect(vocabularyKey(entry({ term: 'Haus' }))).not.toBe(
      vocabularyKey(entry({ term: 'Haus', sourceLang: 'vi', targetLang: 'en' })),
    );
    expect(vocabularyKey(entry({ pos: 'noun' }))).not.toBe(
      vocabularyKey(entry({ pos: 'verb' })),
    );
    // An unknown POS never merges with a known one.
    expect(vocabularyKey(entry({ pos: undefined }))).not.toBe(
      vocabularyKey(entry({ pos: 'noun' })),
    );
    // A deck holds both languages: an English capture never merges with a
    // German one that happens to be spelled the same.
    expect(vocabularyKey(entry({ side: 'target' }))).not.toBe(vocabularyKey(entry()));
  });

  it('finds the card a second save collapses onto, and never across pairs', () => {
    const saved = entry();
    const second = entry({ id: 'w2', pairId: 'p2', surface: 'HAUS' });
    expect(findDuplicateVocabulary([saved], second)?.id).toBe('w1');
    expect(
      findDuplicateVocabulary(
        [{ ...saved, pos: 'noun' }],
        entry({ id: 'w3', pos: 'verb' }),
      ),
    ).toBeUndefined();
    expect(
      findDuplicateVocabulary(
        [saved],
        entry({ id: 'w4', sourceLang: 'vi', targetLang: 'en' }),
      ),
    ).toBeUndefined();
  });

  it('moves the card to the newest sentence and keeps reader state', () => {
    const existing = entry({
      id: 'w1',
      status: 'known',
      entry: 'house',
      tags: ['B1'],
      exportedAt: 999,
      createdAt: 111,
    });
    const merged = mergeVocabularyEntry(
      existing,
      entry({
        id: 'w2',
        pairId: 'p9',
        chapterLabel: 'Kap. 7',
        start: 11,
        end: 15,
        surface: 'Hause',
        context: 'Im Hause wohnt niemand.',
        translation: 'Nobody lives in the house.',
        entry: '',
      }),
    );

    expect(merged).toMatchObject({
      id: 'w1',
      status: 'known',
      tags: ['B1'],
      exportedAt: 999,
      createdAt: 111,
      pairId: 'p9',
      chapterLabel: 'Kap. 7',
      context: 'Im Hause wohnt niemand.',
      translation: 'Nobody lives in the house.',
      surface: 'Hause',
      entry: 'house',
    });
  });

  it('fills a missing gloss and lemma without overwriting an edited one', () => {
    const bare = entry({ entry: '', lemma: undefined });
    expect(
      mergeVocabularyEntry(
        bare,
        entry({ id: 'w2', entry: 'house', glossSource: 'book', lemma: 'Haus', lemmaSource: 'user' }),
      ),
    ).toMatchObject({ entry: 'house', glossSource: 'book', lemma: 'Haus', lemmaSource: 'user' });

    const edited = entry({ entry: 'a building', glossSource: 'user', lemma: 'Haus' });
    expect(
      mergeVocabularyEntry(
        edited,
        entry({ id: 'w2', entry: 'house', glossSource: 'book', lemma: 'Häuser' }),
      ),
    ).toMatchObject({ entry: 'a building', glossSource: 'user', lemma: 'Haus' });
  });
});

describe('book filter', () => {
  it('narrows a deck to one edition and counts what is left', () => {
    const entries = [
      entry(),
      entry({ id: 'w2', bookId: 'book-de', term: 'Möwe' }),
      entry({ id: 'w3', bookId: 'book-other', bookTitle: 'Ein anderes Buch', term: 'Hund' }),
    ];

    expect(
      filterVocabulary(entries, '', 'all', 'book-other').map((row) => row.id),
    ).toEqual(['w3']);
    expect(filterVocabulary(entries, '', 'all', 'book-de')).toHaveLength(2);
    expect(filterVocabulary(entries, '', 'all', 'all')).toHaveLength(3);
    expect(filterVocabulary(entries, 'mö', 'all', 'book-other')).toEqual([]);
    expect(statusCounts(entries, '', 'book-other')).toMatchObject({ all: 1, new: 1 });
    // The book and the status narrow together.
    expect(
      filterVocabulary(
        [entry({ id: 'a', bookId: 'x' }), entry({ id: 'b', bookId: 'x', status: 'known' })],
        '',
        'known',
        'x',
      ).map((row) => row.id),
    ).toEqual(['b']);
  });

  it('lists the deck’s books only when there is a choice to make', () => {
    expect(deckBooks([entry(), entry({ id: 'w2', pairId: 'p2' })])).toEqual([]);
    expect(
      deckBooks([
        entry(),
        entry({ id: 'w2', pairId: 'p2' }),
        entry({ id: 'w3', bookId: 'book-other', bookTitle: 'Ein anderes Buch' }),
      ]),
    ).toEqual([
      { id: 'book-de', title: 'Das Haus am Meer', count: 2 },
      { id: 'book-other', title: 'Ein anderes Buch', count: 1 },
    ]);
  });
});

describe('glossary batch', () => {
  const candidate = (term: string, overrides: Partial<GlossaryCandidate> = {}): GlossaryCandidate => ({
    pairId: `g-${term}`,
    side: 'source',
    start: 0,
    end: term.length,
    term,
    surface: term,
    context: term,
    translation: `gloss of ${term}`,
    entry: `gloss of ${term}`,
    ...overrides,
  });

  it('skips headwords the deck already holds and repeats inside the glossary', () => {
    const deck = [
      entry({ term: 'bleiben' }),
      // A POS-bearing card does not claim a batch headword.
      entry({ id: 'w2', term: 'Haus', pos: 'noun' }),
      entry({ id: 'w3', term: 'Gift', side: 'target' }),
    ];
    const { add, skipped } = planGlossaryBatch(
      [
        candidate('bleiben'),
        candidate('der Leser'),
        candidate('der Leser', { pairId: 'g-2' }),
        candidate('Haus'),
        candidate('Gift'),
      ],
      deck,
      'de',
      'en',
    );

    expect(add.map((row) => row.term)).toEqual(['der Leser', 'Haus', 'Gift']);
    expect(skipped).toBe(2);
  });

  it('never merges across a language pair', () => {
    const { add } = planGlossaryBatch(
      [candidate('Haus')],
      [entry({ term: 'Haus', sourceLang: 'vi', targetLang: 'en' })],
      'de',
      'en',
    );
    expect(add).toHaveLength(1);
  });
});

describe('Anki CSV', () => {
  it('writes the fixed field order with a note, quoted where needed', () => {
    const note = 'A house, not "home".';
    const csv = vocabularyCsv(
      [entry({ context: 'Das Haus,\nam Meer.', entry: 'house by the sea' })],
      new Map([['book-de\u0000p1', note]]),
    );
    const lines = csv.trimEnd().split('\r\n');

    expect(lines[0]).toBe(
      'Word,Surface,Context,Translation,Entry,Book,Chapter,Created,Note',
    );
    expect(lines[1]).toBe(
      'Haus,Haus,"Das Haus,\nam Meer.",The house by the sea.,house by the sea,Das Haus am Meer,Kap. 2,2026-11-18,"A house, not ""home""."',
    );
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('leaves the note empty when the pair has none', () => {
    const csv = vocabularyCsv([entry()]);
    expect(csv).toContain('Kap. 2,2026-11-18,\r\n');
  });

  it('names the file after the pair and the local date', () => {
    expect(vocabularyFileName('de', 'en', new Date(2026, 10, 25))).toBe(
      'de-en-words-2026-11-25.csv',
    );
  });
});
