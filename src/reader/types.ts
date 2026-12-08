export type InlineStyle = 'em' | 'strong';

export interface InlineRun {
  text: string;
  style?: InlineStyle;
  /** A `br`: `text` is ignored, the renderer emits a line break. */
  break?: true;
}

export interface Pair {
  id: string;
  bid: string;
  /** Character offset of the pair inside the block's source text; absent on old imports. */
  start?: number;
  end?: number;
  source: string;
  target: string;
  /** IPA or pinyin of the source sentence, from `data-ipa-pinyin`; absent when the archive has none. */
  ipaPinyin?: string;
  /** Present only when the span carries whitelisted inline markup or a line break. */
  sourceRuns?: InlineRun[];
  targetRuns?: InlineRun[];
}

export type Block =
  | {
      type: 'pairs';
      pairs: Pair[];
      /** `glossary` when the container was an edition glossary entry, not prose. */
      kind?: 'glossary';
    }
  | { type: 'image'; imageId: string; alt: string }
  | { type: 'text'; text: string; runs?: InlineRun[] };

export interface Chapter {
  index: number;
  path: string;
  label: string;
  blocks: Block[];
  pairCount: number;
}

export interface BookImage {
  id: string;
  mediaType: string;
  blob: Blob;
}

export interface BookStats {
  documents: number;
  pairs: number;
  imageBlocks: number;
  images: number;
  textOnlyBlocks: number;
}

export type ReaderTheme = 'light' | 'sepia' | 'dark' | 'system';
export type ReaderPalette = Exclude<ReaderTheme, 'system'>;

export type DisplayMode = 'sentence' | 'paragraph';
export type LanguageOrder = 'source-first' | 'target-first';
export type LanguagesMode = 'both' | 'source' | 'target';
/** IPA or pinyin of the source line: hidden, or one line above each sentence. */
export type IpaPinyinMode = 'off' | 'sentence';

export type DiagnosticsMode = 'basic' | 'detailed';

export interface ReaderSettings {
  fontSize: number;
  lineHeight: number;
  theme: ReaderTheme;
  fontFamily: string;
  displayMode: DisplayMode;
  /** Which languages render: both, source only, or translation only. */
  languages: LanguagesMode;
  languageOrder: LanguageOrder;
  ipaPinyin: IpaPinyinMode;
  /**
   * `detailed` records actions and timings on top of failures. Off by default:
   * a reader's phone pays nothing unless they are hunting a bug.
   */
  diagnostics: DiagnosticsMode;
}

export interface ReadingPosition {
  bookId: string;
  chapterIndex: number;
  pairId: string | null;
  progress: number;
  updatedAt: number;
}

/** Accumulated reading time for one edition, in seconds. */
export interface ReadingTime {
  bookId: string;
  seconds: number;
  updatedAt: number;
}

/** One local calendar day's reading across every book, in seconds. */
export interface ReadingDay {
  date: string;
  seconds: number;
}

/**
 * One stored mark. Offsets are character positions into the pair's source or
 * target string, and `text` is the exact slice so a re-import that changed the
 * sentence can skip the mark instead of highlighting the wrong words.
 */
export type AnnotationKind = 'word' | 'phrase' | 'sentence' | 'passage' | 'note';
export type AnnotationColor = 'yellow' | 'green' | 'blue' | 'pink';

export interface Annotation {
  id: string;
  bookId: string;
  chapterIndex: number;
  pairId: string;
  side: 'source' | 'target';
  start: number;
  end: number;
  text: string;
  kind: AnnotationKind;
  color: AnnotationColor;
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BookGloss {
  id: string;
  pairId: string;
  side: 'source' | 'target';
  start: number;
  end: number;
  term: string;
  lemma?: string;
  pos?: string;
  ipaPinyin?: string;
  gloss: string;
}

/**
 * A word saved from the reader. Vocabulary outlives the book, so it carries
 * the title and chapter label a card needs after deletion. Offsets are pair
 * coordinates, exactly like an annotation.
 */
export type VocabularyStatus = 'new' | 'learning' | 'exported' | 'known';

export interface VocabularyEntry {
  id: string;
  bookId: string;
  bookTitle: string;
  /** The book's language pair at capture. Vocabulary outlives the book, so the
   * Words screen groups and exports by these, never by the open book. */
  sourceLang: string;
  targetLang: string;
  chapterLabel: string;
  pairId: string;
  side: 'source' | 'target';
  start: number;
  end: number;
  term: string;
  surface: string;
  lemma?: string;
  pos?: string;
  lemmaSource?: 'user' | 'table' | 'ai';
  context: string;
  translation: string;
  entry: string;
  glossSource?: 'user' | 'book' | 'ai';
  glossId?: string;
  status: VocabularyStatus;
  tags: string[];
  createdAt: number;
  exportedAt?: number;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  sourceLang: string;
  targetLang: string;
  chapters: Chapter[];
  images: Record<string, BookImage>;
  stats: BookStats;
  warnings: string[];
  /** Edition reference data, not user state; absent when the book ships none. */
  glossary?: BookGloss[];
}

export class ImportError extends Error {}
