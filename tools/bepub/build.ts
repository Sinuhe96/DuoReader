/**
 * Builds an importable BePub ZIP from a story collection.
 *
 * Input: a directory holding `book.json` (order, labels, images, paragraph
 * grouping) and the adapted story JSON files it names, plus their images.
 * Output: `out/books/<slug>.zip` — `manifest.json` + `reader-master.epub`,
 * the only two entries the reader parses (`DATA-FORMAT.md` §1–§4).
 *
 * The story JSON stays verbatim model output: editorial facts (order, label,
 * image placement, paragraph grouping when the model did not emit `p`) live in
 * `book.json`. The neutral emitter lives in `tools/bepub/emit.ts`.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  emitBook,
  type EmitBlock,
  type EmitChapter,
  type EmitImageFile,
  type EmitResult,
  type EmitStats,
} from './emit.ts';

const PIPELINE = 'duoreader-stories-1';

/**
 * One sentence of the model output. Field names are configured by the
 * collection (`source_field`, `target_field`, `ipa_pinyin_field`), so a French
 * story keeps `fr`/`ipa` verbatim instead of being rewritten to `zh`/`pinyin`.
 */
export interface StorySentence {
  id?: number;
  /** 1-based paragraph number; optional when `book.json` gives paragraph lengths. */
  p?: number;
  [field: string]: string | number | undefined;
}

export interface VocabularyEntry {
  [field: string]: string | undefined;
}

export interface StoryFile {
  level?: string;
  sentences: StorySentence[];
  key_vocabulary?: VocabularyEntry[];
  [field: string]: unknown;
}

/** One illustration and the paragraph boundary it follows. */
export interface StoryImageEntry {
  /** Image file, relative to the collection directory. */
  file: string;
  alt?: string;
  /** Insert after this 1-based paragraph; `0` puts it before the first. Defaults to 0. */
  after_paragraph?: number;
}

export interface StoryEntry {
  /** Story JSON, relative to the collection directory. */
  file: string;
  /** Chapter label; defaults to the story's source title field. */
  label?: string;
  /** IPA/pinyin of the title pair; the model does not emit one. */
  ipa_pinyin?: string;
  /** Paragraph lengths in sentences, used when the story has no `p`. */
  paragraphs?: number[];
  /** Illustrations in reading order; each anchors to a paragraph boundary. */
  images?: StoryImageEntry[];
}

/** Story JSON property names; defaults match the Chinese model output. */
export interface StoryFields {
  source: string;
  target: string;
  ipaPinyin: string;
  titleSource: string;
  titleTarget: string;
}

export interface Collection {
  title: string;
  author?: string;
  source_lang?: string;
  target_lang?: string;
  /** Story JSON property holding the source sentence; default `zh`. */
  source_field?: string;
  /** Story JSON property holding the target sentence; default `en`. */
  target_field?: string;
  /** Story JSON property holding the IPA/pinyin; default `ipa_pinyin`. */
  ipa_pinyin_field?: string;
  /** Story JSON property holding the source title; default `title_zh`. */
  title_source_field?: string;
  /** Story JSON property holding the target title; default `title_en`. */
  title_target_field?: string;
  /** Glossary chapter label; default `词汇 · Vocabulary`. */
  glossary_label?: string;
  /** Glossary heading source text; default `词汇`. */
  glossary_title?: string;
  /** Glossary heading target text; default `Vocabulary`. */
  glossary_target?: string;
  created_at?: string;
  stories: StoryEntry[];
}

export type BuildStats = EmitStats;

export type BuildResult = EmitResult;

interface LoadedImage {
  file: string;
  bytes: Uint8Array;
  mediaType: string;
  alt: string;
  after: number;
}

interface LoadedStory {
  entry: StoryEntry;
  data: StoryFile;
  directory: string;
  images: LoadedImage[];
}

const MEDIA_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

function fail(message: string): never {
  throw new Error(message);
}

function mediaTypeFor(name: string): string | undefined {
  return MEDIA_TYPES[name.split('.').pop()?.toLowerCase() ?? ''];
}

function safeName(value: string): string {
  const cleaned = value.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'image';
}

/** Reads a configured string field; missing or non-string fields read empty. */
function fieldText(source: Record<string, unknown>, field: string): string {
  const value = source[field];
  return typeof value === 'string' ? value.trim() : '';
}

/** Groups sentences into paragraphs from `p`, or the declared lengths. */
function paragraphsOf(story: StoryFile, entry: StoryEntry): StorySentence[][] {
  const { sentences } = story;
  if (sentences.length === 0) return [];

  const numbered = sentences.every((sentence) => sentence.p !== undefined);
  if (numbered) {
    const groups = new Map<number, StorySentence[]>();
    for (const sentence of sentences) {
      const key = sentence.p as number;
      const group = groups.get(key);
      if (group) group.push(sentence);
      else groups.set(key, [sentence]);
    }
    const keys = [...groups.keys()].sort((a, b) => a - b);
    return keys.map((key) => groups.get(key) as StorySentence[]);
  }

  if (entry.paragraphs) {
    const total = entry.paragraphs.reduce((sum, length) => sum + length, 0);
    if (total !== sentences.length) {
      fail(
        `${entry.file}: paragraphs cover ${total} sentences but the story has ${sentences.length}.`,
      );
    }
    const groups: StorySentence[][] = [];
    let cursor = 0;
    for (const length of entry.paragraphs) {
      groups.push(sentences.slice(cursor, cursor + length));
      cursor += length;
    }
    return groups;
  }

  if (sentences.some((sentence) => sentence.p !== undefined)) {
    fail(`${entry.file}: either every sentence gets "p" or none does.`);
  }
  return [sentences];
}

function sentencePair(sentence: StorySentence, fields: StoryFields) {
  return {
    source: fieldText(sentence, fields.source),
    target: fieldText(sentence, fields.target),
    ipaPinyin: fieldText(sentence, fields.ipaPinyin) || undefined,
  };
}

async function loadStory(
  directory: string,
  entry: StoryEntry,
  fields: StoryFields,
): Promise<LoadedStory> {
  const path = join(directory, entry.file);
  let data: StoryFile;
  try {
    data = JSON.parse(await readFile(path, 'utf8')) as StoryFile;
  } catch (cause) {
    fail(`${entry.file}: could not read the story JSON (${(cause as Error).message}).`);
  }
  const titleSource = fieldText(data, fields.titleSource);
  const titleTarget = fieldText(data, fields.titleTarget);
  if (!titleSource || !titleTarget) {
    fail(`${entry.file}: ${fields.titleSource} and ${fields.titleTarget} are required.`);
  }
  if (!Array.isArray(data.sentences) || data.sentences.length === 0) {
    fail(`${entry.file}: sentences must be a non-empty array.`);
  }

  const images: LoadedImage[] = [];
  for (const image of entry.images ?? []) {
    const bytes = new Uint8Array(await readFile(join(directory, image.file)));
    const mediaType = mediaTypeFor(image.file);
    if (!mediaType) fail(`${image.file}: unsupported image type.`);
    images.push({
      file: image.file,
      bytes,
      mediaType,
      alt: image.alt ?? '',
      after: image.after_paragraph ?? 0,
    });
  }

  return { entry, data, directory, images };
}

function storyChapter(
  story: LoadedStory,
  index: number,
  total: number,
  fields: StoryFields,
): { chapter: EmitChapter; images: EmitImageFile[] } {
  const { data, entry } = story;
  const id = `s${index + 1}`;
  const href = `${id}.xhtml`;
  let label = entry.label ?? fieldText(data, fields.titleSource);
  if (total > 1) label = `${index + 1} · ${label}`;

  const blocks: EmitBlock[] = [
    {
      type: 'pairs',
      className: 'title-pair',
      strong: true,
      pairs: [
        {
          source: fieldText(data, fields.titleSource),
          target: fieldText(data, fields.titleTarget),
          ipaPinyin: entry.ipa_pinyin,
        },
      ],
    },
  ];

  const paragraphs = paragraphsOf(data, entry);
  const images: EmitImageFile[] = [];
  const atAnchor = new Map<number, EmitBlock[]>();
  const multiple = story.images.length > 1;

  story.images.forEach((image, imageIndex) => {
    if (image.after < 0 || image.after > paragraphs.length) {
      fail(
        `${entry.file}: image ${image.file} anchors after paragraph ${image.after}, ` +
          `outside 0…${paragraphs.length}.`,
      );
    }
    const base = safeName(basename(image.file));
    const name = multiple ? `${id}-${imageIndex + 1}-${base}` : `${id}-${base}`;
    const imageId = multiple ? `img${index + 1}_${imageIndex + 1}` : `img${index + 1}`;
    const emitted: EmitImageFile = {
      id: imageId,
      href: `images/${name}`,
      mediaType: image.mediaType,
      bytes: image.bytes,
    };
    images.push(emitted);
    const block: EmitBlock = { type: 'image', src: emitted.href, alt: image.alt };
    const anchor = image.after;
    const group = atAnchor.get(anchor);
    if (group) group.push(block);
    else atAnchor.set(anchor, [block]);
  });

  blocks.push(...(atAnchor.get(0) ?? []));
  paragraphs.forEach((sentences, paragraphIndex) => {
    blocks.push({
      type: 'pairs',
      className: 'story-p',
      pairs: sentences.map((sentence) => sentencePair(sentence, fields)),
    });
    blocks.push(...(atAnchor.get(paragraphIndex + 1) ?? []));
  });

  return {
    chapter: { id, href, label, blocks },
    images,
  };
}

function glossaryChapter(
  stories: LoadedStory[],
  collection: Collection,
  fields: StoryFields,
): EmitChapter | undefined {
  const withVocabulary = stories.filter((story) => (story.data.key_vocabulary ?? []).length > 0);
  if (withVocabulary.length === 0) return undefined;

  const titleSource = collection.glossary_title ?? '词汇';
  const titleTarget = collection.glossary_target ?? 'Vocabulary';
  const blocks: EmitBlock[] = [
    {
      type: 'pairs',
      className: 'title-pair',
      strong: true,
      pairs: [{ source: titleSource, target: titleTarget }],
    },
  ];

  const grouped = stories.length > 1;
  for (const story of withVocabulary) {
    if (grouped) {
      blocks.push({
        type: 'pairs',
        className: 'glossary-group',
        pairs: [
          {
            source: fieldText(story.data, fields.titleSource),
            target: fieldText(story.data, fields.titleTarget),
          },
        ],
      });
    }
    for (const item of story.data.key_vocabulary ?? []) {
      blocks.push({
        type: 'pairs',
        className: 'glossary-entry',
        pairs: [sentencePair(item as StorySentence, fields)],
      });
    }
  }

  return {
    id: 'glossary',
    href: 'glossary.xhtml',
    label: collection.glossary_label ?? '词汇 · Vocabulary',
    title: `${titleSource} ${titleTarget}`,
    blocks,
  };
}

/**
 * Builds the archive in memory. Deterministic for unchanged input: fixed mtime
 * per ZIP entry and a constant `created_at`.
 */
export async function buildCollection(directory: string): Promise<BuildResult> {
  const bookPath = join(directory, 'book.json');
  let collection: Collection;
  try {
    collection = JSON.parse(await readFile(bookPath, 'utf8')) as Collection;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') {
      fail(
        `book.json: not found. Run "npm run story -- ${directory}" to draft one ` +
          'from the story JSON and images, then review it.',
      );
    }
    fail(`book.json: could not read the collection (${(cause as Error).message}).`);
  }
  if (!collection.title) fail('book.json: title is required.');
  if (!Array.isArray(collection.stories) || collection.stories.length === 0) {
    fail('book.json: stories must be a non-empty array.');
  }

  const lang = collection.source_lang ?? 'zh-Hans';
  const targetLang = collection.target_lang ?? 'en';
  const author = collection.author ?? 'Graded reader';
  const slug = safeName(basename(resolve(directory))).toLowerCase();
  const identifier = `urn:duoreader:${slug}`;
  const fields: StoryFields = {
    source: collection.source_field ?? 'zh',
    target: collection.target_field ?? 'en',
    ipaPinyin: collection.ipa_pinyin_field ?? 'ipa_pinyin',
    titleSource: collection.title_source_field ?? 'title_zh',
    titleTarget: collection.title_target_field ?? 'title_en',
  };

  const stories: LoadedStory[] = [];
  for (const entry of collection.stories) stories.push(await loadStory(directory, entry, fields));

  const chapters: EmitChapter[] = [];
  const images: EmitImageFile[] = [];
  const usedImageNames = new Set<string>();

  stories.forEach((story, index) => {
    const { chapter, images: chapterImages } = storyChapter(story, index, stories.length, fields);
    chapters.push(chapter);
    for (const image of chapterImages) {
      const name = image.href.slice('images/'.length);
      if (usedImageNames.has(name)) fail(`Duplicate image name ${name}.`);
      usedImageNames.add(name);
      images.push(image);
    }
  });

  const glossary = glossaryChapter(stories, collection, fields);
  if (glossary) chapters.push(glossary);

  return emitBook({
    title: collection.title,
    author,
    sourceLang: lang,
    targetLang,
    identifier,
    chapters,
    images,
    createdAt: collection.created_at,
    pipelineVersion: PIPELINE,
    schemaVersion: 1,
  });
}

/** `npm run book -- stories/<collection>` writes `out/books/<slug>.zip`. */
async function main(): Promise<void> {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: npm run book -- stories/<collection> [--out out/books]');
    process.exitCode = 1;
    return;
  }
  const directory = resolve(target);
  const outIndex = process.argv.indexOf('--out');
  const outDir = resolve(outIndex === -1 ? 'out/books' : (process.argv[outIndex + 1] ?? 'out/books'));
  const slug = safeName(basename(directory)).toLowerCase();

  const result = await buildCollection(directory);
  await mkdir(outDir, { recursive: true });
  const path = join(outDir, `${slug}.zip`);
  await writeFile(path, result.archive);

  console.log(
    `${result.title} · ${result.stats.chapters} chapters · ${result.stats.pairs} pairs · ` +
      `${result.stats.paragraphs} paragraphs · ${result.stats.images} image(s)`,
  );
  console.log(
    `${result.bookId} · ${result.stats.readerMasterBytes.toLocaleString('en')} B epub · ` +
      `${result.stats.bytes.toLocaleString('en')} B zip`,
  );
  console.log(path);
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : '';
if (invoked === fileURLToPath(import.meta.url)) {
  await main();
}
