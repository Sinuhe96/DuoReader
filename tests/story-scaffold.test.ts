import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { draftCollection } from '../tools/bepub/story';

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories) await rm(directory, { recursive: true, force: true });
  directories.length = 0;
});

async function collection(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'duoreader-story-'));
  directories.push(directory);
  return directory;
}

describe('draftCollection', () => {
  it('infers Spanish/English fields, paragraphs, and image anchors', async () => {
    const directory = await collection();
    const sentences = Array.from({ length: 6 }, (_, index) => ({
      id: index + 1,
      es: `Oración ${index + 1}.`,
      en: `Sentence ${index + 1}.`,
    }));
    await writeFile(
      join(directory, 'story.json'),
      JSON.stringify({ title_es: 'El oso', title_en: 'The Bear', sentences }),
    );
    await mkdir(join(directory, 'images'));
    await writeFile(join(directory, 'images', 'b.jpg'), 'b');
    await writeFile(join(directory, 'images', 'a.jpg'), 'a');

    const result = await draftCollection(directory);
    const story = result.collection.stories[0];

    expect(result.collection.title).toBe('El oso');
    expect(result.collection.source_lang).toBe('es');
    expect(result.collection.target_lang).toBe('en');
    expect(result.collection.source_field).toBe('es');
    expect(result.collection.target_field).toBe('en');
    expect(result.collection.title_source_field).toBe('title_es');
    expect(result.collection.title_target_field).toBe('title_en');
    expect(result.collection.glossary_label).toBe('Vocabulario · Vocabulary');
    expect(story.paragraphs).toEqual([3, 3]);
    expect(story.images).toEqual([
      { file: 'images/a.jpg', after_paragraph: 1 },
      { file: 'images/b.jpg', after_paragraph: 2 },
    ]);
    expect(story.images?.every((image) => image.alt === undefined)).toBe(true);
  });

  it('keeps the model paragraph numbers and IPA field', async () => {
    const directory = await collection();
    const sentences = [
      { id: 1, fr: 'Un jour.', ipa: 'œ̃ ʒuʁ', en: 'One day.', p: 1 },
      { id: 2, fr: 'Très chaud.', ipa: 'tʁɛ ʃo', en: 'Very hot.', p: 1 },
      { id: 3, fr: 'Fin.', ipa: 'fɛ̃', en: 'The end.', p: 2 },
    ];
    await writeFile(
      join(directory, 'story.json'),
      JSON.stringify({ title_fr: 'Un jour', title_en: 'One Day', sentences }),
    );

    const result = await draftCollection(directory);
    const story = result.collection.stories[0];

    expect(result.collection.source_lang).toBe('fr');
    expect(result.collection.ipa_pinyin_field).toBe('ipa');
    expect(story.paragraphs).toBeUndefined();
    expect(story.images).toBeUndefined();
  });
});
