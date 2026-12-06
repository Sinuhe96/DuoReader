/**
 * Translation skeleton: the plain-text contract between this toolchain and an
 * external translator (human or LLM).
 *
 * The translator sees `Unit.text` only — no markup. Formatting is reapplied
 * deterministically from three sources, in this order:
 *
 *  - `unit.role` (`dialogue`/`mixed`) → the unit's own quotation marks, read
 *    with a per-language quote table (`quotes.ts`);
 *  - `unit.marks` with `rule: 'refrain'` → a confirmed entry in `refrains`;
 *  - `unit.marks` with `rule: 'manual'` → reported, never guessed.
 *
 * A `<br>` ends a unit and is recorded as `br_after`, so line breaks
 * survive translation without appearing in the text the translator reads.
 */
export type BlockType = 'h1' | 'h2' | 'h3' | 'p' | 'blockquote' | 'li' | 'image';

/** `title` = heading block; `dialogue` = every emphasized range is quoted. */
export type UnitRole = 'title' | 'narr' | 'dialogue' | 'mixed';

export type MarkStyle = 'em' | 'strong';

/**
 * `quote` is recomputed from the translation's punctuation, `phrase` is looked
 * up in `refrains`, `manual` means the source emphasized something the rules
 * cannot reconstruct — it is reported and left plain.
 */
export type MarkRule = 'quote' | 'refrain' | 'manual';

export interface Mark {
  style: MarkStyle;
  rule: MarkRule;
  /** Source text of the emphasized range, for reports and phrase lookup. */
  text: string;
  /** Offsets in `Unit.text`, end-exclusive. */
  start: number;
  end: number;
  /** 1-based occurrence of `text` inside the unit, for phrase re-application. */
  occurrence?: number;
}

export interface Unit {
  id: number;
  block: number;
  /** Plain text, one line: no markup, no line breaks, whitespace collapsed. */
  text: string;
  role: UnitRole;
  /** Number of line breaks the source put after this unit (0, 1, or 2+). */
  br_after: number;
  marks: Mark[];
}

export interface Block {
  id: number;
  type: BlockType;
  units: number[];
  /** Set when `type` is `image`; the picture has no translatable text. */
  image?: { src: string; alt: string };
}

/**
 * A phrase emphasized in the source that cannot be derived from punctuation —
 * a refrain, a bolded word. The translator (or the reviewer) supplies the
 * target-language wording; `confirmed` gates re-application.
 */
export interface Refrain {
  id: string;
  style: MarkStyle;
  source: string;
  target: Record<string, string>;
  confirmed: boolean;
  /** Times the phrase is emphasized in the skeleton; set by `extract`. */
  occurrence?: number;
}

export interface SkeletonStats {
  blocks: number;
  units: number;
  words: number;
  images: number;
  em: number;
  strong: number;
  /** Elements that contributed text but no formatting, by tag name. */
  unwrapped: Record<string, number>;
}

export interface SkeletonSource {
  /** EPUB path as given to `extract`; `build` re-opens it for the images. */
  epub: string;
  /** Spine document inside that EPUB. */
  href: string;
}

export interface Skeleton {
  doc_id: string;
  /** Where the chapter came from; absent on a hand-written skeleton. */
  source?: SkeletonSource;
  source_lang: string;
  title: string;
  blocks: Block[];
  units: Unit[];
  refrains: Refrain[];
  warnings: string[];
  stats: SkeletonStats;
}

/** `rows[String(unitId)][lang]`. Absent or empty = untranslated. */
export type Rows = Record<string, Record<string, string>>;

/**
 * One glossary term. The translator supplies `source` in the source language
 * and `target` in the target language; `note` is an optional learner hint
 * (plural, stem change, irregular past) and is rendered after the target term,
 * parenthesized, because the archive has no third field on a pair.
 */
export interface VocabularyEntry {
  source: string;
  target: string;
  note?: string;
}

/** `vocabulary.jsonl`, in the order the glossary should read. */
export type Vocabulary = VocabularyEntry[];
