/**
 * Sentence segmentation. `Intl.Segmenter` is the baseline; a fragment that
 * starts lowercase or is only a closing quote is folded back into the previous
 * sentence, which is what dialogue and OCR line breaks need.
 */
export function splitSentences(text: string, lang: string): string[] {
  const normalised = text.replace(/\s+/g, ' ').trim();
  if (!normalised) return [];
  const segmenter = new Intl.Segmenter(lang, { granularity: 'sentence' });
  const fragments = [...segmenter.segment(normalised)]
    .flatMap((fragment) => splitAtDashBoundary(fragment.segment))
    .map((fragment) => fragment.trim())
    .filter(Boolean);

  const sentences: string[] = [];
  for (const fragment of fragments) {
    const previous = sentences.at(-1);
    const quoteOnly = /^["'”’»›)\]]+$/u.test(fragment);
    // A lowercase start is an attribution (`she shrieked`) or a sentence
    // continued inside a quote. Unicode `Ll`, not a Latin range: `à-ỹ` also
    // contains uppercase `Đ` (U+0110) and the uppercase Vietnamese vowels.
    const lowerContinuation = previous !== undefined && /^\p{Ll}/u.test(fragment);
    if (previous !== undefined && (quoteOnly || lowerContinuation)) {
      sentences[sentences.length - 1] = `${previous} ${fragment}`;
    } else {
      sentences.push(fragment);
    }
  }
  return mergeMidSentenceQuote(sentences);
}

/**
 * A quotation that closes mid-sentence — `« Ben ! Voyons ! » comme …` — must
 * stay one sentence: the exclamation marks inside the guillemets are not
 * sentence ends. ICU splits at them anyway. When a fragment contains a closing
 * quote followed by a lowercase continuation, fold it back to the fragment
 * that opened the quote.
 */
function mergeMidSentenceQuote(sentences: string[]): string[] {
  for (let end = 0; end < sentences.length; end++) {
    if (!closesQuoteMidSentence(sentences[end])) continue;
    let start = end - 1;
    while (start >= 0 && !hasUnclosedOpeningQuote(sentences[start])) start--;
    if (start < 0) continue;
    const merged = sentences.slice(start, end + 1).join(' ');
    sentences.splice(start, end + 1 - start, merged);
    end = start;
  }
  return sentences;
}

/**
 * The fragment must contain an unmatched closing quote followed by lowercase.
 * A fragment that opens and closes its own quote (`« … » elles …`) is already
 * one unit and must not pull in earlier sentences.
 */
function closesQuoteMidSentence(text: string): boolean {
  if (!/[»”]\s*\p{Ll}/u.test(text)) return false;
  return quoteBalance(text) < 0;
}

function hasUnclosedOpeningQuote(text: string): boolean {
  return quoteBalance(text) > 0;
}

function quoteBalance(text: string): number {
  const opens = (text.match(/[«“]/g) ?? []).length;
  const closes = (text.match(/[»”]/g) ?? []).length;
  return opens - closes;
}

/**
 * ICU treats `. — ` as a sentence continuation, but a dialogue line starts a
 * new sentence after the dash. Split only after terminal punctuation and
 * before a dash that starts an uppercase word, so a dash inside a sentence
 * stays.
 */
function splitAtDashBoundary(text: string): string[] {
  return text.split(/(?<=[.!?…])\s+(?=—\s+\p{Lu})/u);
}

export function cleanParagraph(value: string): string {
  return value
    .normalize('NFC')
    .replace(/\u00ad/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,.;:!?])(?=[A-Za-zÀ-ỹ])/g, '$1 ')
    .trim();
}
