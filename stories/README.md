# stories/ — authored collections

One directory per collection. A directory is the source of one importable
BePub ZIP: the reader consumes only `reader-master.epub`, which the builder
generates from the story JSON and image files that live here.

```
stories/sima-guang/
  book.json            collection order, labels, paragraph grouping, images
  sima-guang.json       the adapted story, verbatim model output
  images/zagang.jpg     one illustration
```

Build (writes `out/books/<dir>.zip`, gitignored):

```bash
npm run book -- stories/sima-guang
```

## Starting a collection

Put the adapted story JSON in `stories/<name>/`, then let the scaffolder write
`book.json` and, when an EPUB is given, extract its images:

```bash
npm run story -- stories/the-bear-and-the-bee \
  --epub "test_data/Fable Stories.epub" \
  --chapter "The Bear and the Bee"
```

`--chapter` is the human title from the EPUB's NCX, not the coded filename;
`npm run epub-images -- "<epub>" --list` prints the titles and hrefs. The
scaffolder:

- infers the source and target sentence/title fields from the story JSON
  (`--source`/`--target` override; English is the default target),
- uses the model's `p` paragraph numbers, or groups the sentences into
  paragraphs of 4 when `p` is absent (`--paragraph-size <n>`),
- spreads the images across those paragraphs and writes their `images[]`
  entries,
- picks a vocabulary title from the language codes.

The result is a draft. Review the paragraph lengths, image anchors, and alt
text, then build:

```bash
npm run book -- stories/<name>
```

Without `--epub`, `npm run story -- stories/<name>` uses images already in
`images/`. Pass `--force` to replace an existing `book.json`. `npm run book`
still requires `book.json`; if it is missing, it points at `npm run story`.

## `book.json`

| Field | Meaning |
|---|---|
| `title` | Book title shown in the library and in the OPF `dc:title` |
| `author` | OPF `dc:creator` and the NCX `docAuthor` |
| `source_lang` | BCP-47 tag on `reader-src`; also decides spacing (below) |
| `target_lang` | BCP-47 tag on `reader-tgt` |
| `source_field` | Story JSON property holding the source sentence; default `zh` |
| `target_field` | Story JSON property holding the target sentence; default `en` |
| `ipa_pinyin_field` | Story JSON property holding the IPA/pinyin; default `ipa_pinyin` |
| `title_source_field` | Story JSON property holding the source title; default `title_zh` |
| `title_target_field` | Story JSON property holding the target title; default `title_en` |
| `glossary_label` | Glossary chapter label; default `词汇 · Vocabulary` |
| `glossary_title` / `glossary_target` | Glossary heading pair; default `词汇` / `Vocabulary` |
| `created_at` | Optional; pinned timestamp in `manifest.json`. Keep it fixed so rebuilds stay byte-identical |
| `stories[]` | One chapter per story, in reading order |
| `stories[].file` | Story JSON, relative to the collection |
| `stories[].label` | Chapter label in the chapter sheet; defaults to the source title field; prefixed `1 · ` when the collection has several |
| `stories[].ipa_pinyin` | IPA/pinyin of the title pair (the model does not emit one) |
| `stories[].paragraphs` | Paragraph lengths in sentences, used when the story has no `p` |
| `stories[].images[]` | Illustrations in reading order; each anchors to a paragraph boundary |
| `stories[].images[].file` | Image, relative to the collection |
| `stories[].images[].alt` | `alt` text; defaults to empty |
| `stories[].images[].after_paragraph` | `0` puts the picture before the first paragraph; `n` puts it after paragraph `n`; defaults to `0` |

## Story JSON (model output)

```json
{
  "title_zh": "…", "title_en": "…", "level": "HSK 2-3",
  "sentences": [{ "id": 1, "zh": "…", "ipa_pinyin": "…", "en": "…", "p": 1 }],
  "key_vocabulary": [{ "zh": "…", "ipa_pinyin": "…", "en": "…" }]
}
```

The field names are not fixed. The pronunciation-bearing side is the source,
because the reader draws IPA/pinyin above the **source** only. For
`stories/little-red-hen/` that is French: the model's `ipa` belongs to `fr`,
so `book.json` keeps the JSON verbatim and sets `source_field: "fr"`,
`target_field: "en"`, `title_source_field: "title_fr"`,
`title_target_field: "title_en"`, and `ipa_pinyin_field: "ipa"`. The English
is the historical original, but it has no pronunciation field and is the
translation from the reader's point of view.

`stories/sima-guang/` predates the `ipa_pinyin` name, so its JSON still says
`pinyin`; `book.json` bridges that with `ipa_pinyin_field: "pinyin"`.

Require from the model, on top of the base prompt (`test_data/Sima Guang.json`
kept the first version):

1. **`sentences[].p`** — 1-based paragraph number. Without it every sentence of
   a story becomes one paragraph, and paragraph mode shows one long block.
2. **Sentence alignment 1-to-1** (already required) and **`ipa_pinyin` on
   every sentence** — the reader draws it above the source (`DESIGN.md` §18).

Append this to the prompt, after the output-format block:

```text
- Give every sentence a numbered paragraph: add "p": 1 for the first
  paragraph, 2 for the next, and so on. Sentences in the same paragraph
  share the same "p". Break at least every 6–10 sentences.
- Keep "ipa_pinyin" on every sentence and every "key_vocabulary" entry.
- Do not mention images, files, chapters, or page numbers; the build owns
  those.
```

Illustration placement is editorial, never a model field: the model may
describe the picture in `alt`, but the file, its anchor, and the label are
`book.json`'s business.

`level` and `title_en` are carried for future use; the reader has no field for
the level yet.

## What the builder emits

- `reader-master.epub`: EPUB 2, one XHTML per story plus a glossary chapter,
  NCX with one labelled `navPoint` per document, illustration files under
  `OEBPS/images/`. Every paragraph is one container that owns its
  `reader-pair` spans (`DATA-FORMAT.md` §4).
- `manifest.json`: `title`, languages, byte length and sha256 of
  `reader-master.epub`.
- No `original.epub`, `bilingual-*.epub`, or `bilingual-pairs.csv`; the reader
  never parses them (`DATA-FORMAT.md` §5).

Mapping details worth knowing:

- The title pair is the first block, both sides wrapped in `<strong>`; the
  reader has no heading block, so this is the only bilingual title that
  renders as text.
- Offsets are cumulative inside the paragraph container with a **0-character
  gap for Chinese/Japanese** and a 1-character gap for spaced languages, which
  `blockParagraph` turns back into the exact source paragraph.
- `data-ipa-pinyin` rides on `reader-src`; the glossary chapter does the same
  for every vocabulary entry.
- Each illustration is its own container (`<div class="illustration"><img …>`)
  between paragraph containers; an `<img>` inside a pair container would land
  after that container's pairs.
- With several images the names are `<story>-<n>-<basename>` and the OPF ids
  `img<story>_<n>`; a single image keeps `<story>-<basename>` so an unchanged
  one-image collection rebuilds to the same `book.id`.
- Block ids (`bid`) are contiguous from 0 across the book; pair ids are
  `<bid>:<start>:<end>` and unique.

## Illustrations from a full EPUB

When the story text is an adapted model output but the pictures live in a
publisher EPUB, copy the chapter's images first. This is not the
two-edition pipeline in `ALIGNMENT.md`: there the pairs come from two complete
texts and sentence alignment; here the text is model output and only the
pictures are borrowed.

```bash
npm run epub-images -- "test_data/Fable Stories.epub" --list
npm run epub-images -- "test_data/Fable Stories.epub" "The Little Red Hen" stories/little-red-hen/images
```

The chapter argument is the NCX title shown in that list (case-insensitive;
the sample's trailing empty `()` is ignored). A substring of the spine href
still works as a fallback. The command writes the referenced images with their
basenames and prints the `images[]` entries. `npm run story -- ... --epub ...
--chapter ...` runs this step and writes the draft `book.json` in one command.

Paragraph grouping and each `after_paragraph` anchor stay editorial: the
adapted text is not the EPUB's text, so image placement cannot be derived from
it. The scaffolder's even spread is a starting point, not a final layout.

`stories/little-red-hen/` is the worked example: 8 illustrations extracted
from *Fable Stories*, 11 paragraphs of 54 French/English sentence pairs with
IPA above the French, and an 11-entry `Vocabulaire · Vocabulary` chapter.

`stories/the-oak-tree/` repeats the whole pipeline with no changes to `tools/`:
6 illustrations from the same EPUB, 9 paragraphs of 29 French/English pairs
with IPA, and an 11-entry glossary. It is the regression case for the commands
above.

`stories/the-bear-and-the-bee/` is the Spanish/English case: 39 pairs in 12
paragraphs and 8 illustrations from *Fable Stories*. Its model JSON has no
pronunciation field, so the book has no IPA/pinyin line even when the setting
is on.

## Editions

The book identity is the sha256 of `reader-master.epub`, so the builder pins a
fixed ZIP mtime (`2026-01-01`) and a constant `created_at`: rebuilding unchanged
input produces the same id. Any text, image, or producer-format change (such
as the 0.22.0 `data-ipa-pinyin` rename) produces a **new edition** —
the library imports it as a separate book and the old reading position does not
carry over (`DESIGN.md` §19 rule 4). Add the stories first, then publish.

## Ritual

```bash
npm run story -- stories/<collection>  # only when drafting book.json
npm run book -- stories/<collection>   # build
npm test                               # builder contract in tests/bepub-builder.test.ts
```

Import the ZIP on a device (or in Chromium through `npm run test:e2e`'s
server); check the chapter sheet lists every story plus the glossary, each
illustration is where its `images[].after_paragraph` says, and IPA/pinyin
appears above the source with `IPA / Pinyin: Above source`.
Device-verified on 2026-12-02: pinyin above the Chinese in `sima-guang`, and
IPA above the French in `little-red-hen`.
