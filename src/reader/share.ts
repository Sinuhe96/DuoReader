import { blockParagraph } from './paragraph';
import type { Chapter } from './types';

/** Which line of a pair a share carries. One language per share. */
export type ChapterSide = 'source' | 'target';

/**
 * One chapter as plain text for another app (a TTS reader, Notes, Mail): one
 * paragraph per block, a blank line between paragraphs, images skipped. A `br`
 * inside a paragraph becomes a line break.
 *
 * A share carries one language, because a TTS voice reads one. The source keeps
 * the publisher's own spacing; the translation joins its own sentences and
 * omits a pair the edition never translated rather than padding it with the
 * source. A text-only block is source text and belongs to the source side.
 */
export function chapterText(chapter: Chapter, side: ChapterSide): string {
  const paragraphs: string[] = [];
  for (const block of chapter.blocks) {
    if (block.type === 'pairs') {
      const line = blockParagraph(block);
      const runs = side === 'source' ? line.source : line.target;
      // A `<br>` may have been written in place of the space before it, and the
      // publisher often kept both; a break owns one trailing blank either way.
      const text = runs
        .map((run) => (run.break ? '\n' : run.text))
        .join('')
        .replace(/[ \t]+\n/g, '\n')
        .trim();
      if (text) paragraphs.push(text);
    } else if (block.type === 'text' && side === 'source') {
      const text = block.runs
        ? block.runs
            .map((run) => (run.break ? '\n' : run.text))
            .join('')
            .replace(/[ \t]+\n/g, '\n')
        : block.text;
      if (text.trim()) paragraphs.push(text.trim());
    }
  }
  return paragraphs.join('\n\n');
}
