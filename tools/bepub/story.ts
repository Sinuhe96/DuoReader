/**
 * Scaffolds a collection's `book.json` from its story JSON and images.
 *
 * `npm run story -- stories/the-bear-and-the-bee`
 *
 * The model JSON stays the source of truth for text, titles, and vocabulary;
 * this command only fills the editorial fields the builder needs. It infers
 * the source/target sentence fields, title fields, paragraph lengths (when the
 * model did not emit `p`), and spreads existing images across the paragraphs.
 * The result is a draft to review, not a finished layout.
 *
 * Passing `--epub <file> --chapter "<human title>"` first extracts that
 * chapter's images with `epub-images.ts`; the title is the NCX label, not the
 * coded spine filename.
 */
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Collection, StoryEntry } from './build.ts';
import { extractChapterImages } from './epub-images.ts';

const CREATED_AT = '2026-01-01T00:00:00+00:00';
const DEFAULT_PARAGRAPH_SIZE = 4;
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg']);
const RESERVED_FIELDS: Record<string, true> = {
  id: true,
  p: true,
  ipa: true,
  pinyin: true,
  ipa_pinyin: true,
  note: true,
  pos: true,
};
const IPA_FIELDS = ['ipa_pinyin', 'ipa', 'pinyin'] as const;
const VOCABULARY_TITLES: Record<string, string> = {
  en: 'Vocabulary',
  es: 'Vocabulario',
  fr: 'Vocabulaire',
  de: 'Wortschatz',
  it: 'Vocabolario',
  pt: 'Vocabulário',
  vi: 'Từ vựng',
  zh: '词汇',
  ja: '語彙',
  ko: '어휘',
};

export interface DraftOptions {
  storyFile?: string;
  source?: string;
  target?: string;
  /** Sentences per generated paragraph when the story has no `p`. */
  paragraphSize?: number;
}

export interface DraftResult {
  collection: Collection;
  storyFile: string;
  warnings: string[];
  sentenceCount: number;
}

type Sentence = Record<string, unknown>;

function fail(message: string): never {
  throw new Error(message);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function languageTag(key: string): string {
  return /^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/i.test(key) ? key : 'und';
}

function vocabularyName(key: string): string {
  return VOCABULARY_TITLES[key.split('-')[0].toLowerCase()] ?? 'Vocabulary';
}

function titleField(data: Record<string, unknown>, lang: string, label: string): string {
  const base = lang.split('-')[0];
  for (const field of [`title_${lang}`, `title_${base}`, 'title']) {
    if (text(data[field])) return field;
  }
  fail(`${label}: add title_${lang} (or title) to the story JSON.`);
}

async function storyFile(directory: string, explicit?: string): Promise<string> {
  if (explicit) {
    return isAbsolute(explicit) ? explicit : join(directory, explicit);
  }
  const entries = await readdir(directory, { withFileTypes: true });
  const files = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.toLowerCase().endsWith('.json') &&
        entry.name.toLowerCase() !== 'book.json',
    )
    .map((entry) => entry.name);
  if (files.length === 0) fail(`${directory}: no story JSON found.`);
  if (files.length > 1) {
    fail(`${directory}: several story JSON files; pass --story <file>.`);
  }
  return join(directory, files[0]);
}

function sentenceKeys(sentences: Sentence[]): string[] {
  const keys = new Set<string>();
  for (const sentence of sentences) {
    for (const [key, value] of Object.entries(sentence)) {
      if (
        typeof value === 'string' &&
        value.trim() &&
        !Object.hasOwn(RESERVED_FIELDS, key)
      ) {
        keys.add(key);
      }
    }
  }
  return [...keys];
}

function paragraphLengths(
  sentences: Sentence[],
  size: number,
  label: string,
): number[] | undefined {
  const numbered = sentences.filter((sentence) => typeof sentence.p === 'number');
  if (numbered.length === sentences.length) return undefined;
  if (numbered.length > 0) {
    fail(`${label}: either every sentence gets "p" or none does.`);
  }
  const count = Math.max(1, Math.ceil(sentences.length / Math.max(1, size)));
  const base = Math.floor(sentences.length / count);
  const extra = sentences.length % count;
  return Array.from({ length: count }, (_, index) => base + (index < extra ? 1 : 0));
}

function paragraphCount(sentences: Sentence[], lengths: number[] | undefined): number {
  if (lengths) return lengths.length;
  return new Set(sentences.map((sentence) => sentence.p as number)).size;
}

async function imageNames(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(join(directory, 'images'), { withFileTypes: true });
    return entries
      .filter(
        (entry) =>
          entry.isFile() &&
          IMAGE_EXTENSIONS.has(extname(entry.name).slice(1).toLowerCase()),
      )
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  } catch {
    return [];
  }
}

/**
 * Reads one story JSON and returns a draft collection. Images already present
 * in `<directory>/images/` are included with evenly spread anchors.
 */
export async function draftCollection(
  directory: string,
  options: DraftOptions = {},
): Promise<DraftResult> {
  const path = await storyFile(directory, options.storyFile);
  const label = basename(path);
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  } catch (cause) {
    fail(`${label}: could not read the story JSON (${(cause as Error).message}).`);
  }
  if (!Array.isArray(data.sentences) || data.sentences.length === 0) {
    fail(`${label}: sentences must be a non-empty array.`);
  }
  const sentences = data.sentences as Sentence[];
  const keys = sentenceKeys(sentences);
  if (keys.length < 2) {
    fail(`${label}: expected two sentence text fields, found ${keys.join(', ') || 'none'}.`);
  }

  const warnings: string[] = [];
  const target = options.target ?? (keys.includes('en') ? 'en' : keys[1]);
  const source = options.source ?? keys.find((key) => key !== target);
  if (!source || !target || source === target) {
    fail(`${label}: pass --source <field> and --target <field>; found ${keys.join(', ')}.`);
  }
  if (!keys.includes(source) || !keys.includes(target)) {
    fail(`${label}: source/target must be among ${keys.join(', ')}.`);
  }
  const extra = keys.filter((key) => key !== source && key !== target);
  if (extra.length > 0) {
    warnings.push(`Ignoring additional text fields: ${extra.join(', ')}.`);
  }

  const sourceTitleField = titleField(data, source, label);
  const targetTitleField = titleField(data, target, label);
  const titleSource = text(data[sourceTitleField]) as string;

  const ipaField = IPA_FIELDS.find((field) =>
    sentences.some((sentence) => text(sentence[field])),
  );
  const lengths = paragraphLengths(
    sentences,
    options.paragraphSize ?? DEFAULT_PARAGRAPH_SIZE,
    label,
  );
  if (lengths) {
    warnings.push(
      `Generated ${lengths.length} paragraph(s) of ~${options.paragraphSize ?? DEFAULT_PARAGRAPH_SIZE} sentences; review the lengths.`,
    );
  }

  const images = await imageNames(directory);
  const paragraphs = paragraphCount(sentences, lengths);
  const story: StoryEntry = {
    file: relative(directory, path).replaceAll('\\', '/'),
    label: titleSource,
  };
  if (lengths) story.paragraphs = lengths;
  if (images.length > 0) {
    story.images = images.map((name, index) => ({
      file: `images/${name}`,
      after_paragraph: Math.max(
        1,
        Math.min(
          paragraphs,
          Math.round(((index + 0.5) * paragraphs) / images.length),
        ),
      ),
    }));
    warnings.push('Image anchors are spread evenly; review their paragraph positions.');
  } else {
    warnings.push('No images found; the book will be text-only.');
  }

  const glossarySource = vocabularyName(source);
  const glossaryTarget = vocabularyName(target);
  const collection: Collection = {
    title: titleSource,
    author: 'Adapted story · Graded reader',
    source_lang: languageTag(source),
    target_lang: languageTag(target),
    source_field: source,
    target_field: target,
    title_source_field: sourceTitleField,
    title_target_field: targetTitleField,
    glossary_label: `${glossarySource} · ${glossaryTarget}`,
    glossary_title: glossarySource,
    glossary_target: glossaryTarget,
    created_at: CREATED_AT,
    stories: [story],
  };
  if (ipaField) collection.ipa_pinyin_field = ipaField;

  return { collection, storyFile: path, warnings, sentenceCount: sentences.length };
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function usage(): void {
  console.error(
    'Usage: npm run story -- <collection-dir> [options]\n' +
      '\n' +
      '  --story <file>          Story JSON (default: the only one in the dir)\n' +
      '  --source <field>        Source sentence field (default: non-en)\n' +
      '  --target <field>        Target sentence field (default: en)\n' +
      '  --paragraph-size <n>    Sentences per paragraph when the JSON has no p (default: 4)\n' +
      '  --epub <file>           Extract chapter images before writing book.json\n' +
      '  --chapter <title>       Chapter title in the EPUB (NCX label)\n' +
      '  --force                 Replace an existing book.json',
  );
  process.exitCode = 1;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let directory = '';
  let epub: string | undefined;
  let chapter: string | undefined;
  let force = false;
  const options: DraftOptions = {};

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--help') {
      usage();
      return;
    }
    if (arg === '--force') {
      force = true;
    } else if (arg === '--story') {
      options.storyFile = args[++index];
    } else if (arg === '--source') {
      options.source = args[++index];
    } else if (arg === '--target') {
      options.target = args[++index];
    } else if (arg === '--paragraph-size') {
      const value = Number(args[++index]);
      if (!Number.isInteger(value) || value < 1) fail('--paragraph-size must be a positive integer.');
      options.paragraphSize = value;
    } else if (arg === '--epub') {
      epub = args[++index];
    } else if (arg === '--chapter') {
      chapter = args[++index];
    } else if (!directory) {
      directory = arg;
    } else {
      fail(`Unexpected argument "${arg}".`);
    }
  }

  if (!directory) {
    usage();
    return;
  }
  if ((epub && !chapter) || (!epub && chapter)) {
    fail('--epub and --chapter go together.');
  }

  await mkdir(directory, { recursive: true });
  if (epub) {
    const extracted = await extractChapterImages(epub, chapter as string, join(directory, 'images'));
    console.error(`Chapter: ${extracted.chapter.title} — ${extracted.chapter.href}`);
    console.error(`Extracted ${extracted.names.length} image(s).`);
  }

  const bookPath = join(directory, 'book.json');
  if (!force && (await exists(bookPath))) {
    fail(`${bookPath} already exists; pass --force to replace it.`);
  }

  const { collection, warnings, sentenceCount } = await draftCollection(directory, options);
  await writeFile(bookPath, `${JSON.stringify(collection, null, 2)}\n`);
  console.log(`Wrote ${bookPath}`);
  console.log(
    `  ${collection.source_lang} → ${collection.target_lang}, ` +
      `${sentenceCount} sentences, ` +
      `${collection.stories[0].paragraphs?.length ?? 'model'} paragraph(s), ` +
      `${collection.stories[0].images?.length ?? 0} image(s)`,
  );
  for (const warning of warnings) console.log(`  ! ${warning}`);
  console.log(`Review it, then run: npm run book -- ${directory}`);
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : '';
if (invoked === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(`Error: ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
