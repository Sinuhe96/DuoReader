import { describe, expect, it } from 'vitest';
import { chapterText } from '../src/reader/share';
import type { Chapter, Pair } from '../src/reader/types';

function pair(overrides: Partial<Pair> & { source: string }): Pair {
  return { id: '1:0:0', bid: '1', target: '', ...overrides };
}

function chapter(blocks: Chapter['blocks']): Chapter {
  return { index: 0, path: 'c1.xhtml', label: 'Chapter 1', blocks, pairCount: 1 };
}

describe('chapterText', () => {
  it('rebuilds the source with the publisher spacing and one paragraph per block', () => {
    const text = chapterText(
      chapter([
        {
          type: 'pairs',
          pairs: [
            pair({ id: 'a', start: 0, end: 18, source: 'Jetzt erzähle ich', target: 'Now I tell' }),
            pair({
              id: 'b',
              start: 19,
              end: 33,
              source: 'die Geschichte.',
              target: 'the story.',
            }),
          ],
        },
        { type: 'pairs', pairs: [pair({ id: 'c', source: 'Zweiter Absatz.', target: 'Second paragraph.' })] },
      ]),
      'source',
    );

    expect(text).toBe('Jetzt erzähle ich die Geschichte.\n\nZweiter Absatz.');
  });

  it('joins the translation and skips a pair the edition never translated', () => {
    const text = chapterText(
      chapter([
        {
          type: 'pairs',
          pairs: [
            pair({ id: 'a', source: 'Erste', target: 'First' }),
            pair({ id: 'b', source: 'ohne Übersetzung', target: '' }),
            pair({ id: 'c', source: 'Dritte.', target: 'Third.' }),
          ],
        },
      ]),
      'target',
    );

    expect(text).toBe('First Third.');
  });

  it('turns a line break into a newline and drops images', () => {
    const text = chapterText(
      chapter([
        {
          type: 'pairs',
          pairs: [
            pair({
              id: 'a',
              source: '',
              sourceRuns: [
                { text: '»Nein«, sagt der Hund, ' },
                { text: '', break: true },
                { text: '»ich habe zu tun.«' },
              ],
              targetRuns: [
                { text: '“No,” says the dog, ' },
                { text: '', break: true },
                { text: '“I am busy.”' },
              ],
              target: '“No,” says the dog, “I am busy.”',
            }),
          ],
        },
        { type: 'image', imageId: 'i1', alt: 'An oak tree' },
      ]),
      'target',
    );

    expect(text).toBe('“No,” says the dog,\n“I am busy.”');
  });

  it('keeps a text-only block on the source side only', () => {
    const blocks: Chapter['blocks'] = [
      { type: 'text', text: 'Ein Vorwort ohne Übersetzung.' },
      { type: 'pairs', pairs: [pair({ id: 'a', source: 'Satz.', target: 'Sentence.' })] },
    ];

    expect(chapterText(chapter(blocks), 'source')).toBe(
      'Ein Vorwort ohne Übersetzung.\n\nSatz.',
    );
    expect(chapterText(chapter(blocks), 'target')).toBe('Sentence.');
  });

  it('leaves the pronunciation line out of both sides', () => {
    const blocks: Chapter['blocks'] = [
      {
        type: 'pairs',
        pairs: [
          pair({
            id: 'a',
            source: '很久以前',
            target: 'Long ago',
            ipaPinyin: 'Hěn jiǔ yǐqián',
          }),
        ],
      },
    ];

    expect(chapterText(chapter(blocks), 'source')).toBe('很久以前');
    expect(chapterText(chapter(blocks), 'target')).toBe('Long ago');
  });

  it('is empty for a chapter of illustrations', () => {
    expect(
      chapterText(chapter([{ type: 'image', imageId: 'i1', alt: 'An oak tree' }]), 'source'),
    ).toBe('');
  });
});
