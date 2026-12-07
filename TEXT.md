# TEXT.md — plain-text translation with deterministic formatting

**Status:** toolchain shipped (`npm run text`). Two Fable Cottage chapters are
the first cases; neither is imported into the reader yet.

Turns an EPUB chapter into a **plain-text skeleton** the translator can work on
without markup, then puts the formatting back from the translation's own
punctuation. The translator never sees a tag; the tags are not lost either.

Run from the repository root. Every option accepts both `--name value` and
`--name=value`, and options may come before or after the positional arguments.

```
npm run text -- extract "<epub>" --list
npm run text -- extract "<epub>" "<chapter title>" out/text/<case> --target de
npm run text -- apply   out/text/<case> [rows.jsonl] --target de
npm run text -- apply   out/text/<case> --target de
```

Chapter documents are parsed as XHTML (`application/xhtml+xml`), because EPUB
chapters use self-closing `<title/>`, `<link/>`, and `<meta/>`: the HTML parser
never closes `<title/>` and swallows the body, which made whole books extract
as zero units. Prose that sits directly in a `<div>` or `<section>` (no `<p>`)
becomes a paragraph, the same split `src/reader/parse.ts` applies to a plain
EPUB.

Contract for the archive the reader consumes: `DATA-FORMAT.md`. Alignment of two
existing editions: `ALIGNMENT.md`. Authored collections: `stories/README.md`.

## 1. Why the markup cannot just travel with the text

Inline formatting is unreliable in source editions, and a translator that sees
tags makes predictable mistakes:

|Observed in `test_data/`|Count|Consequence|
|---|---|---|
|`<em>` spanning two sentences (`<em>“Not me,” … “I'm too busy.”<br />“Not me,”</em>`)|~40% of Fable's 544 `em`|Translated as one unit, the second sentence inherits the first's quotation marks|
|`<em>` covering a refrain (`all by herself`, `all the way`)|116 in Fable|Not a quotation, so punctuation alone cannot reproduce it|
|`<em>` that is neither quotation nor refrain (`especially`, `magic!”`)|~70 distinct|Some are typos in the source; guessing an offset is worse than dropping it|
|`<em>` used for *speech* in a book whose quotations are straight `"` and curly `“` mixed|Fable, *The Oak Tree*|A per-language regex alone cannot match them|

A tags-in, tags-out round trip therefore has three failure modes: the
translator reflows a tag across the sentence boundary it moved, it drops a tag,
or it invents one. All three are silent. The skeleton makes formatting a
*property of the source position*, not of the text the translator edits.

## 2. What is kept, and what is dropped

|Source markup|Decision|Why|
|---|---|---|
|`<p>`, `<h1>`–`<h6>`, `<li>`, `<blockquote>`|**kept** as the block type|Structure the reader renders; no ambiguity|
|`<br />`|**kept** as a break *between units*, never inside one|A break is meaningful (verse, dialogue turn). A break inside a translated unit cannot be placed reliably|
|`<em>`, `<i>`|**kept** when it coincides with a quotation (rule `quote`) or is a confirmed refrain (rule `refrain`); otherwise *dropped and reported*|Covered below|
|`<b>`, `<strong>`|**kept** only as a confirmed refrain (`refrains.jsonl`, style `strong`); otherwise *dropped and reported*|Bold in the sample is a heading or a single emphasized word; a rule cannot place it after translation|
|`<u>`, `style="text-decoration: underline"`|**dropped**|Decoration, not meaning; `<u>` is not semantic|
|`<sup>`, `<sub>`|**dropped**, text kept inline|Footnote numbers are edition-specific; the marker would drift|
|`<a>`|**dropped**, text kept|Links point into the source edition and are dead in a rebuilt book|
|`<img>`|**kept** as its own image block, in flow|Position is deterministic; the picture itself is extracted separately (`epub-images`)|
|`<ruby>`, `<rt>`|**dropped**, warning per document|Pinyin/furigana is edition data; the reader has its own IPA/pinyin line (`DATA-FORMAT.md` §4)|
|`class`, `id`, `lang`, `dir`|**dropped**|Presentational or edition-internal|

Two rules drive the inline decision:

1. **A tag is kept only if a deterministic rule can put it back.** Quotation
   emphasis has such a rule (the target's own quotation marks); a refrain has
   one because the translator supplies the wording; everything else does not.
2. **A dropped tag is reported, never silently guessed.** `apply-report.md`
   lists every unit where the source emphasized something that stayed plain, so
   a reviewer can promote a repeat offender into `refrains.jsonl`.

## 3. The skeleton

`skeleton.json` is the whole contract; `translations.jsonl` is its plain-text
projection for the translator.

```json
{
  "doc_id": "little-red-hen",
  "source_lang": "en",
  "title": "The Little Red Hen ()",
  "blocks": [
    { "id": 0, "type": "h1", "units": [0] },
    { "id": 7, "type": "p", "units": [12, 13, 14, 15] },
    { "id": 11, "type": "image", "units": [], "image": { "src": "../Images/0003.jpg", "alt": "" } }
  ],
  "units": [
    { "id": 13, "block": 7, "text": "“Raspberries!” she squeals.", "role": "dialogue",
      "br_after": 0,
      "marks": [{ "style": "em", "rule": "quote", "text": "“Raspberries!”", "start": 0, "end": 14 }] }
  ],
  "refrains": [
    { "id": "em:all by herself.", "style": "em", "source": "all by herself.",
      "target": { "de": "ganz allein." }, "confirmed": true, "occurrence": 2 }
  ],
  "warnings": [],
  "stats": { "blocks": 17, "units": 64, "words": 521, "images": 8, "em": 43, "strong": 0 }
}
```

**Unit.** One sentence, or one title, or one fragment between breaks. A
sentence cut is suppressed while a quotation is open, so one speech is one
unit; a break lost that way is counted and warned about. `text` is plain: no
markup, whitespace collapsed, zero-width characters removed.

**Block.** Typed container: `h1`–`h3`, `p`, `li`, `blockquote`, or `image`.
Units are joined with a space, or with `<br />` where `br_after` says so.

**Mark.** `{ style, rule, text, start, end }`, offsets in the *source* unit.
`rule` is what `apply` acts on:

|Rule|Set when|Re-applied as|
|---|---|---|
|`quote`|the emphasized range lies inside a quotation|the nth quotation of the target, re-scanned with the target language's quote table|
|`refrain`|the range matches a `refrains.jsonl` entry|the nth occurrence of that entry's target wording|
|`manual`|anything else|nothing; reported in `apply-report.md`|

**Role.** `title` for a heading, `dialogue` when only speech is inside the quotes,
`mixed` when narration shares the unit, `narr` when no emphasis coincides with a
quotation. The role is informational for the translator and decides nothing at
apply time except whether a unit is worth checking.

**Refrain.** A phrase the source emphasized in more than one place, in
`refrains.jsonl`. The tool writes the source side, so the translator never has
to find the phrases inside the row text; it only supplies the target wording:

```json
{"source": "all by herself.", "style": "em", "target": "ganz allein."}
```

A non-empty `target` is what confirms the refrain: the marks carry
`rule: "refrain"` from `extract` and the renderer looks the wording up. An
empty target (left so on purpose, because the translation has no place for the
phrase) keeps the range plain and the tool reports it. Re-running `extract`
reads the file back, so filled wordings survive; `apply` and `build` read it
beside the skeleton with no flag.

**Vocabulary.** The glossary, `vocabulary.jsonl`, one term per line, in reading
order:

```json
{"source": "the fox", "target": "der Fuchs", "note": "die Füchse"}
```

`source` is the source-language citation form, `target` the contextual meaning
in the target language, `note` an optional hint that prevents an error (plural,
separable prefix, stem change, irregular past). `build` turns the list into a
second chapter, `glossary.xhtml`, labelled `Vocabulary · Wortschatz` from a
per-language name table; `--glossary-source-title`/`--glossary-target-title`
override the heading pair. The note follows the target term in parentheses,
because an archive pair has two lines and no third field — dropping the hint
would defeat the file, and a new element would change the reader contract for
every collection.

The file replaces `key_vocabulary` from the old model JSON, where terms lived
beside the sentences. A row is keyed by a unit id and a term is not, so the
glossary is its own artifact: it survives re-extraction, it is validated on its
own (`validateVocabulary`), and a chapter may ship without one. `extract` seeds
an empty file only when none exists, so re-running for refrains never discards a
translator's glossary. Duplicates are errors; a `source` whose wording the
chapter does not contain is a warning, because a citation form (`laufen`)
legitimately differs from the inflected text (`läuft`).

## 4. Quotation tables

`tools/text/quotes.ts` holds the pair table per language; the extractor and the
renderer both read it, so source and target agree on what a quotation is.

|Language|Pairs, in preference order|
|---|---|
|`en`|`“…”`, `‘…’`, `"…"`|
|`de`|`„…“`, `»…«`, `“…”`, `‚…‘`|
|`fr`, `es`, `it`, `pt`, `nl`|`«…»`, `“…”`, `‘…’`|
|`ru`|`«…»`, `„…“`|
|`pl`|`„…”`, `«…»`|
|`zh`|`“…”`, `「…」`|
|`ja`|`「…」`, `『…』`|
|anything else|a default set of the five common pairs|

The scan is a stack: an opener pushes its acceptable closers, and a closer only
pops the top. That is what stops an apostrophe (`that’s`) from ending a speech,
and it accepts the mixed punctuation real books contain — `“Nah, that's not an
apple tree,"` opens curly and closes straight.

**Unbalanced target = error.** If the target's quotations do not balance,
`apply` writes nothing and names the unit: emphasis would otherwise land on half
a sentence.

## 5. Why emphasis is placed by position, not by offset

Offsets belong to the source text and mean nothing after translation. Two
positions survive:

- **Quotation ordinal.** The nth italicized quotation in the source takes the
  nth quotation in the target. A translator that merges two speeches produces
  one quotation where two were expected, which is a reported warning, not a
  misplaced tag.
- **Refrain occurrence.** `Mark.occurrence` says which occurrence of the phrase
  the source emphasized, so the second `all the way` is the second one in the
  target.

That is the whole reason a translator can rewrite a sentence completely and
still get the italics back.

## 6. Commands

Run from the repository root. Every option accepts both `--name value` and
`--name=value`, and options may come before or after the positional arguments.

```bash
# skeleton + prompt + prefilled refrains.jsonl
npm run text -- extract "test_data/Fable Stories.epub" "The Little Red Hen" out/text/little-red-hen --target de

# same, with a per-language grammar brief appended to prompt.md
npm run text -- extract "test_data/Fable Stories.epub" "The Oak Tree" out/text/the-oak-tree \
  --target de --brief tools/text/briefs/de.md

# with a filled refrain table from a previous run
npm run text -- extract "…" "The Little Red Hen" out/text/little-red-hen \
  --target de --refrains out/text/little-red-hen/refrains.jsonl

# translated rows in, chapter.xhtml + apply-report.md out
npm run text -- apply out/text/little-red-hen --target de

# translated rows in, importable BePub ZIP out (default out/books/<doc>-<lang>.zip)
npm run text -- build out/text/little-red-hen --target de \
  --title "Die kleine rote Henne" --author "Fable Cottage" \
  --out out/books/little-red-hen-en-de.zip
```

`extract` writes `skeleton.json` (including `source: { epub, href }`, so a later
`build` can re-open the edition for its images), `translations.jsonl` (one row
per unit: `id`, `role`, `text`), `prompt.md` (the contract a translator is
given), and two channels with their source side prefilled:
`refrains.jsonl` and `vocabulary.jsonl` (empty; the glossary is the
translator's). `apply` accepts the jsonl a translator returns, or
`{ "<id>": { "<lang>": "…" } }`, validates it, and writes `chapter.xhtml`.
`build` accepts the same input and emits the archive.

The rows path is optional: it defaults to `rows.jsonl` beside `skeleton.json`,
and a bare name is resolved in that case directory, so `apply <case>` works.
The rows file may be passed alone (its directory is then the case). One paste
may hold every returned file: a line that is exactly `rows.jsonl`,
`vocabulary.jsonl`, or `refrains.jsonl` starts that section, and text before
the first header is the rows. A glossary or refrain file with content beside
the skeleton wins over a pasted section; the paste is used while those
`extract` seeds are still empty.

`apply` and `build` refuse to write when the rows have **errors**: a row id that
is not in the skeleton, duplicated ids, markup in a translation, a newline
inside a value, an unbalanced target quotation, or a confirmed refrain with no
wording. Warnings — an untranslated unit, a quotation count that dropped, a
`manual` mark — let them write. `--force` writes despite errors and records
them in the report.

Validation is `tools/text/validate.ts`; it is pure, so a CI check or an app-side
import can reuse it without the CLI.

### The translator prompt

`tools/text/prompt.ts` writes `prompt.md`, the document the translator is
given. It names each returned file, states their exact line shapes, asks for six
to twelve glossary entries, and ends with the check the model must run before
answering. Three rules are deliberate:

- **It states no row count.** A count pasted into a hand-copied prompt goes
  stale, and the ids are unit ids, not 1..n. The file is the only honest source
  of both, so the prompt tells the model to read it.
- **The row, not the sentence, is the alignment unit.** The app pairs the whole
  row: one block shows its source opposite its target, and position, highlights,
  and vocabulary resolve by row id. The extractor already emits rows that hold
  several sentences (one quoted speech is one unit; a `<br />` ends a unit), so
  a sentence-level 1:1 rule cannot hold. The prompt therefore asks for the same
  rows in the same order and the same quoted passages inside each row, and
  leaves sentence splitting inside a row to the translator.
- **Language expertise is a brief, not a template.** Word order, register, level,
  and orthography differ by target language and by audience. `--brief <file>`
  appends that text under `## Language brief`; `tools/text/briefs/de.md` is the
  A1–A2 German one (subordinate-clause verb final, no Plusquamperfekt or
  passive, no genitive, real umlauts and ß, German quotation marks, pronoun
  gender). Level and variety live there: they are instructions to the
translator, not fields of the archive.

### The archive `build` emits

`tools/text/bind.ts` is the only place the skeleton meets the archive contract,
and it hands everything to `tools/bepub/emit.ts` — pair ids, `data-bid`,
`data-start`, the OPF/NCX, `manifest.json`, and `book.id` stay the emitter's
job (`DATA-FORMAT.md`).

|Skeleton|Archive|
|---|---|
|`block.type: "p"`|one `p.story-p` holding one `reader-pair` per unit|
|`block.type: "h1"`|`p.title-pair` with a `strong` pair|
|`block.type: "li"` / `"blockquote"`|`p.text-block`|
|`block.type: "image"`|`div.illustration > img`, bytes copied from the source EPUB|
|unit|`reader-pair` with `reader-src` = the source unit and `reader-tgt` = the translation|
|source emphasis|`reader-src` runs built straight from `unit.marks` offsets, spaces at a styled edge intact so the runs concatenate back to the pair text|
|re-applied formatting|`<em>`/`<strong>`/`<br />` in `reader-tgt`; the source keeps its own `<em>`/`<strong>`|
|`vocabulary.jsonl`|a second chapter, `glossary.xhtml`: a title pair, then one pair per term|

One pair per unit is deliberate: sentence mode steps through units, word lookup
needs a pair id, and paragraph mode joins the block's pairs exactly as it joins
a hand-authored collection's. The paragraph is still one block.

The result parses through `parseBePubZip` and renders in the app with no reader
change; that is the round trip `tests/text.test.ts` pins.

### The human loop, and what it reports

`extract` → translate → `build` is three commands. `refrains.jsonl` and
`vocabulary.jsonl` sit beside the skeleton and are read automatically;
`--refrains`/`--vocabulary` point elsewhere when they live somewhere else.
`--out <zip>` names the archive, so two languages of the same chapter do not
collide. Everything the tools cannot fix is in
`apply-report.md`: the vocabulary list, notes that belong to no unit, units left
untranslated, and formatting warnings that name the phrase and its unit
(`refrain "den ganzen Weg" not found in the translation` is a real finding — the
translation dropped the words). Warnings never block a build; errors do.

## 7. Decisions, with the evidence behind them

**D1 — Do not translate markup.** 455 of Fable's 544 `em` spans are partial
sentence ranges, and 172 cross a sentence boundary. Any translator that
reflows the sentence must move the tags with it; the skeleton removes the job
instead of asking the model to do it well.

**D2 — Recover emphasis from the target's punctuation, not from the source's.**
Emphasis in these books is overwhelmingly *speech*: 469 of 587 emphasized
ranges coincide with a quotation. Once the language tables exist, the target
already marks its own dialogue; nothing needs to be transmitted. French `«…»`,
German `„…“`, and Spanish `«…»` come out right without the translator seeing a
single tag.

**D3 — Refrains are explicit data, not a heuristic.** `all by herself` recurs
three times in one story; a pattern match could find it, but every match is a
guess about which occurrence the source meant. A one-line table entry is
cheaper and auditable, and `occurrence` removes the ambiguity.

**D4 — Drop what cannot be reconstructed, and say so.** A silent drop teaches
nobody; `apply-report.md` grouped by cause is the review queue. Bold text in
the corpus is 14 inline words plus headings; underline and superscript are
decoration. None of them justify a per-book rule.

**D5 — Breaks end a unit.** A break inside a translated sentence cannot be
placed by any rule and is not worth a placeholder syntax in the prompt. Cutting
at the break costs one row per line and keeps the translator's job unchanged.

**D6 — The skeleton is edition data; only `bind.ts` speaks archive.** The
reader's storage schema never sees a skeleton, and the archive never sees a
`rule`. `build` maps blocks to emitter blocks and runs, then `emitBook` owns
ids, offsets, the OPF/NCX, and `book.id` — so this path cannot drift from the
story builder or the aligner (`DATA-FORMAT.md`). One pair per unit, not per
block: the reader's sentence stepping, word lookup, and paragraph join already
work pair by pair.

## 8. Known gaps

- **One source chapter per invocation.** A book still needs a loop over NCX
  entries; the ids are per-document, so nothing collides, but there is no
  collection-level driver yet. One invocation does emit two archive chapters
  (the story and its glossary).
- **`apply` still writes source image hrefs.** The standalone `chapter.xhtml`
  keeps the edition's `../Images/…` paths; `build` repoints them and `apply`
  does not, because it is the inspection path, not the deliverable.
- **No `h4`–`h6` distinction**: all become `h3`.
- **A quotation inside a quotation** is one span, so only the outer pair is
  emphasized. In the sample this does not occur.
- **Manual emphasis is not inferred.** A source that italicizes a ship name or
  a foreign word mid-sentence loses it unless it is promoted to a refrain.
- **The tool does not translate.** It prepares rows and validates them; the
  translation is the caller's, deliberately, so no API key or network path
  enters the app (`LEARNING.md` D12).
