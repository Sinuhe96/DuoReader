# AGENTS.md — Linguet index

Start here. This file is the master index for AI agents and for anyone returning
to the repo: where things live, how to run them, what must not break, and which
quirks are deliberate.

## 1. Documents

| File | Role |
|---|---|
| `AGENTS.md` | This index: map, commands, invariants, quirks, workflow |
|`DESIGN.md`|Reader brief: product, data model, constraints, risks, milestones M0–M5; display modes in §18|
|`DATA-FORMAT.md`|BePub ZIP contract: outer archive, `manifest.json`, `reader-master` pair markup, offsets, derived artifacts, generation checklist|
|`ALIGNMENT.md`|Source-edition alignment: adapters, case manifest, sentence DP, review, failure catalogue, reuse checklist; first English→Vietnamese case built|
|`LEARNING.md`|Learning layer: capture, dictionary, TTS, Anki, AI, with option/pro-con dossiers and L0–L5|
|`stories/README.md`|Story-collection contract: `book.json`, adapted story JSON and the prompt fields the builder needs, build command, edition rules|
|`TEXT.md`|Plain-text translation contract: skeleton schema, which inline markup is kept or dropped and why, quote tables, refrain table, `npm run text` extract/apply, validation rules|

Rule: each subsystem gets one topic document; `DESIGN.md` links to it and stays
compact. Add new documents to the table above.

## 2. Code map

| Path | Role |
|---|---|
| `index.html` | App shell; meta tags; inline first-paint theme shim |
| `src/main.ts` | All UI and interaction: library, import, reader, learning sheet, Words sheet, settings dialog, position tracking, service-worker registration, update toast; the app's scroll helpers (`scrollTop()`, `scrollTo()`) own all scrolling |
| `src/build-info.ts` | `BUILD_INFO` injected at build time; `formatBuildTag` |
|`src/reader/parse.ts`|Outer ZIP → `reader-master.epub` → OPF/NCX/spine → chapters, pairs, images, optional edition glossary, stats, warnings; computes `book.id`; contract in `DATA-FORMAT.md`|
| `src/reader/archive.ts` | ZIP access and XML parsing helpers; `ImportError` for user-facing failures |
| `src/reader/types.ts` | `Book`, `Chapter`, `Block`, `Pair`, `InlineRun`, `Annotation`, `BookGloss`, `VocabularyEntry`, `ReaderSettings`, `DisplayMode`, `LanguagesMode`, `LanguageOrder`, `IpaPinyinMode`, `ReadingPosition`, `ReadingTime`, `ReadingDay`, `ReaderTheme`/`ReaderPalette` |
| `src/reader/paragraph.ts` | `blockParagraph(block)` — `InlineRun[]` for source (offset gaps) and target (single-space join), plus `ranges` mapping each pair to DOM text offsets; `paragraphIpaPinyin(block)` for a block's one-line IPA/pinyin; `ipaPinyinLang(sourceLang)` for its BCP 47 tag; render-time only |
| `src/reader/marks.ts` | `markTextRange(line, start, end, className)` — splits text nodes and wraps a range in `<mark>`; skips `.ipa-pinyin`; returns the marks so a word can carry its annotation id; never `innerHTML` |
| `src/reader/words.ts` | `wordAt(text, offset, lang)` (`Intl.Segmenter`), `adjacentWords`/`extendWordRange` for phrase ranges, `pairTextMap` (pair string ↔ DOM runs, breaks included), `glossAt` (overlap then exact term) and `glossSpanAt` (longest covering gloss), `countWords`; pure, unit-tested |
| `src/reader/vocabulary.ts` | Words screen logic: `groupVocabulary` (one group per language pair, largest first, newest-first rows), `filterVocabulary`/`statusCounts`/`deckBooks` (search, status, and the per-book narrowing), `READER_STATUSES` (the three the reader sets), `vocabularyKey`/`findDuplicateVocabulary`/`mergeVocabularyEntry` (one card per headword and POS per deck), `planGlossaryBatch` (what an `Add N to Words` tap would write), `languageName`/`pairTitle`, `vocabularyCsv` (Anki field order), `vocabularyFileName`; pure, unit-tested |
| `src/reader/position.ts` | `textPairId`, `firstPairId` (pairs first, then a plain chapter's first text block), `chapterForPair` (pair id → owning chapter, text passages included), `progressAt` — pair-based progress |
| `src/reader/share.ts` | `chapterText(chapter, 'source' \| 'target')` — one chapter as plain text for another app: one paragraph per block, one language per share, translation skips untranslated pairs, IPA excluded; pure, unit-tested |
| `src/log.ts` | Diagnostics ring buffer (400 entries, in memory): `logAction`/`logProblem`, `logTimed`/`logTimer`, `formatLog`, `installLogCapture` for console and uncaught errors; pure, unit-tested |
| `src/reader/settings.ts` | Defaults, normalization, themes, `DISPLAY_MODES`, `LANGUAGE_MODES`, `LANGUAGE_ORDERS`, `IPA_PINYIN_MODES`, `resolveTheme`, `THEME_COLORS`, `THEME_HINT_KEY` |
| `src/reader/reading-time.ts` | Session minutes (rounded-up span plus the grace minute), `localDateKey`, `formatReadingTime`; pure, unit-tested |
| `src/reader/fonts.json` | Font catalog (`id`, `label`, `stack`, `default`) |
| `src/reader/fonts.ts` | Catalog accessors: `READER_FONTS`, `DEFAULT_FONT_ID`, `normalizeFontId`, `fontStack` |
| `src/storage/library.ts` | IndexedDB (idb) v7: books, content, images, positions, reading totals (by book), reading days (by local date), settings, annotations (by book, pair, chapter), vocabulary (by book, pair, term, status, languages), glossaries (by book); `ensurePersistent` |
| `src/styles.css` | Theme variables, reader typography, library, sheet/dialog styles |
| `vite.config.ts` | Base `/DuoReader/`, git-derived build identity, `build-manifest.json` plugin, PWA/precache |
| `tools/bepub/build.ts` | Story collection front-end: `book.json` + story JSON (configurable language fields, multiple images) → neutral emitter; deterministic BePub ZIP |
| `tools/bepub/story.ts` | `npm run story -- <dir>`: drafts `book.json` from the single story JSON and images; infers sentence/title fields, paragraph lengths, image anchors, and glossary labels. `--epub/--chapter` extracts images first |
| `tools/bepub/emit.ts` | Neutral BePub emitter: chapters/blocks → OPF, NCX, XHTML, `reader-master.epub`, `manifest.json`; shared by stories and the aligner |
| `tools/bepub/epub-images.ts` | `npm run epub-images -- <epub> --list` lists chapters; `<epub> <chapter-title-or-href> <dir>` copies the images one spine document references and prints the `images[]` entries |
| `tools/align/` | Two-edition aligner: EPUB and PDF-OCR adapters, sentence DP, review HTML, aligned-book emitter; `npm run align -- out/align/<case>/case.json` |
| `tools/text/` | Plain-text translation: `extract` an EPUB chapter into a skeleton (blocks, units, emphasis rules, refrain table, empty `vocabulary.jsonl`), `apply` translated rows back into XHTML, `build` rows plus the glossary into an importable ZIP; `prompt.ts` writes the translator contract and `briefs/<lang>.md` supplies grammar and level; `npm run text -- extract\|apply\|build`; contract in `TEXT.md` |
| `stories/<collection>/` | Authored collections: `book.json`, verbatim model story JSON, images; built into `out/books/*.zip` (gitignored) |
| `tests/*.test.ts` | Vitest: parse (offsets, inline runs, IPA/pinyin), paragraph derivation, position, reading time, settings, storage, build info, BePub builder, EPUB chapter lookup, collection scaffolding, translation pipeline (extract, render, refrains, vocabulary, validation, archive binding) |
| `tests/e2e/*.spec.ts` | Playwright against `dist/`; `book-fixture.ts` builds a tiny EPUB |
| `.github/workflows/` | CI: install, test, build, Playwright, deploy to Pages |

## 3. Commands

```bash
npm ci                 # install
npm run dev            # dev server, network-visible
npm run build          # tsc --noEmit + vite build → dist/
npm test               # vitest
npm run test:e2e       # build, then Playwright (Chromium, 390×844)
npm run preview        # serve dist/ locally
npm run story -- stories/<collection>   # draft book.json from the story JSON and images
npm run epub-images -- <epub> --list    # chapter titles for image extraction
npm run book -- stories/<collection>   # story collection → out/books/<collection>.zip
npm run align -- out/align/<case>/case.json   # two editions → out/books/<id>.zip
npm run text -- extract "<epub>" "<chapter>" out/text/<case> --target de   # skeleton + prompt; --brief <file>
npm run text -- apply out/text/<case> rows.jsonl --target de              # rows → chapter.xhtml
npm run text -- build out/text/<case> rows.jsonl --target de              # rows → out/books/<doc>-<lang>.zip
```

There is no linter or formatter configuration; `tsc` strict plus the tests are
the gate. CI checks out full history because the build number is the commit count.

## 4. Invariants

1. **Book text is rendered with `textContent`.** Never `innerHTML` for imported
   content; images come only from local blobs.
2. **Reading makes zero network requests.** Any network feature is an explicit
   user action with visible UI (see `LEARNING.md` D12).
3. **Editions are immutable.** `book.id` is `book-<sha256 prefix>` of
   `reader-master.epub`; the same ZIP always yields the same id, and a changed
   export is a new book. Never mutate a stored book in place.
4. **Settings enter the app only through `normalizeSettings`.** Unknown or
   legacy values fall back to defaults; do not trust stored data.
5. **Safari does not keep Blobs in IndexedDB reliably.** Store image bytes and
   rebuild the Blob on read (`StoredImage.bytes`); `blob` is legacy.
6. **A sheet opens on its heading, not on a control.** `showModal()` focuses
   the first control; the settings sheet puts `tabIndex = -1` on its heading so
   the thumb never lands on a choice it did not make. (Before 0.12.6 that also
   stopped iOS from opening a `<select>` picker on open.)
7. **`data-theme` only ever holds a resolved palette** (`light|sepia|dark`);
   `system` is resolved before it reaches the DOM.
8. **Version lives in `package.json` and `package-lock.json` together**; bump
   before a release commit — minor for behaviour, patch for fixes.
9. **`dist/`, `test_data/`, and `out/` are gitignored.** Never commit built
   output, generated ZIPs, or book files; `stories/` holds text and images and
   is committed.
10. **A push deploys.** Every push to `main` runs CI and publishes Pages; the
    build number increments with every commit, even a docs-only one.
11. **State ownership is fixed** (`DESIGN.md` §19): settings are one global
    record and import never writes them; content is per book and replaced on
    re-import; a position is per book and resolves by pair id before chapter
    index; annotations and the edition glossary are per book; reading time is
    per book plus a global local-day log (the book total is deleted with the
    book, the day log is not); and vocabulary is global user state that
    survives both a re-import and a book deletion, and is grouped by its stored
    language pair (`by-languages`), never by the open book.
    `tests/e2e/state-contract.spec.ts` pins all the rules; classify any new
    persistent state there, and extend that test, before adding it.
12. **A modal sheet owns the gesture.** The viewport never scrolls (`html` and
    `body` are `overflow: hidden`) and `#app` is the app's only scroller, so a
    top-layer `<dialog>`'s scroll chain stops at a viewport that cannot move
    and never passes through the pane that holds the story. `sheetGestureGuard()`
    only keeps the sheet sane: it never cancels a `touchmove` that starts on a
    control, so a range slider follows the finger from anywhere on its track.
    Nothing may use `window.scrollY` or `window.scrollTo`; use the app's
    `scrollTop()`/`scrollTo()` helpers. `tests/e2e/sheet-scroll.spec.ts` pins
    the structure and the behaviour, and the suite runs in Chromium **and**
    WebKit — the bug only ever reproduced in the engine behind iOS Safari.

## 5. Quirks worth knowing

- **Windows shell:** no `python`/`python3`. Bash coreutils, `rg`, `jq`, `sd`,
  `node` are available. Git prints LF→CRLF warnings; ignore them.
- **Version bumps:** `npm version` refuses with "Version not changed" once
  `package.json` is already edited; set the version in both manifests directly.
- **Stale service worker while developing:** an old SW can serve an older bundle
  on the same origin, so a new build looks unchanged. Use a fresh port, or
  unregister the SW, delete caches, delete the `duoreader` database, then reload.
- **e2e runs against `dist/`** and its own preview server on port 4173 with base
  path `/DuoReader/`; `npm run test:e2e` builds first.
- **Authored books are produced, not hand-written.** `npm run book --
  stories/<collection>` (`tools/bepub/build.ts`) emits `reader-master.epub` and
  `manifest.json`; the story JSON stays verbatim model output and
  `book.json` owns order, labels, paragraphs, and image placement. Three rules
  it exists to enforce: one container per paragraph that directly owns its
  `reader-pair` spans; a `navPoint` for **every** spine document (an unlabelled
  one between labelled ones is merged into the previous chapter); the
  illustration as its own `<div>` container, never inside a pair container.
  ZIP mtimes are pinned to 2026-01-01 and `created_at` is a constant, so
  unchanged input rebuilds to the same bytes and the same `book.id`.
- **Library cards stay inside the column.** `.book-list` is
  `grid-template-columns: minmax(0, 1fr)`, not the default `auto`: an `auto`
  track takes its width from a nowrap title, which widened the whole page on
  iPhone and pushed `Delete` off-screen. Below 30rem a card is one column —
  info full width, `Read`/`Delete` splitting the row — and above it the actions
  sit beside the info with each button bounded to 4.5–8rem. Titles, authors,
  and meta lines clip with an ellipsis; `tests/e2e/library-card.spec.ts` pins
  the phone and wide shapes.
- **A sheet's drag used to pan the page behind it.** Two event-based patches
  failed before the cause was found, and the reason is worth keeping: the
  first (`overflow: hidden` on `<html>`) cannot work on iOS, which ignores root
  `overflow` when deciding whether a touch may pan the viewport; the second
  (cancelling `touchmove`) had a hole — whenever the sheet itself overflowed,
  the sheet's `overflow-y: auto` ancestor "owned" the gesture and it was
  allowed through. The fix is structural: the viewport never scrolls and the
  story lives in `#app`, a pane that is not an ancestor of the dialog, so the
  sheet's scroll chain stops at a viewport that cannot move. Chromium never
  reproduced the original bug, which is why two patches could ship uncaught —
  the suite now runs in WebKit as well.
- **The sheet owns its controls, and nothing under it filters.** Two backdrop
  filters were live beneath the top layer: the frosted bar (`blur(12px)`) and
  the sheet's `::backdrop` (`blur(2px)`). On iOS 26, opening a native
  `<select>` picker there made the compositor re-snapshot them, and the
  picker's shadow arrived about a second late. 0.12.5 dropped the backdrop
  blur (a 40% tint separates the sheet) and switched the bar's blur off while
  any `dialog[open]` exists — that helped, but the first tap on a control
  still sometimes opened the picker and closed it again. Both are the platform
  picker's own (a WebKit/iOS 26 defect, not the page's), so 0.12.6 removed
  every `<select>` from the sheet: choice rows are `aria-pressed` buttons.
  Keep both rules — no filter under a sheet, no native picker in one; a
  regression is only ever noticed on a device, never in CI. 0.25.6 removed the
  bar's filter entirely (opaque `--bg`), because a sticky backdrop-sampling
  layer inside the scroller is what went unpainted after an iPad page zoom.
- **The reading bar is a layout row, not a sticky element.** `body` is a
  two-row grid: `#chrome` holds `.topbar`, `#app` holds the story and is the
  only scroller. A `position: sticky` bar inside the accelerated pane had its
  top recomputed per frame, and on iPad a page zoom could leave it invisible
  with its box still reserved until a rubber-band pull repainted it (0.25.6;
  the reporter's page-zoom suspicion was consistent, not proven). Anchors use
  the pane's own `getBoundingClientRect().top` — `scrollTop() + rect.top` is
  content-relative, so the bar's height must come back out of it.
  The body grid's one column is `minmax(0, 1fr)`, not the implicit `auto`:
  both rows share it, so the bar's nowrap book title would set the column's
  min-content width, and a long title (`Mademoiselle Fifi and Other
  Stories--Bilingual Edition (English / French)`, 0.28.1) widened the bar and
  `#app` together past a 390 px screen; the viewport never scrolls, so the
  story was clipped at the right edge. `reader-width.spec.ts` pins it.
  `sheet-scroll.spec.ts` pins that the bar is outside `#app`, `static`,
  filterless, opaque, and ends exactly where the pane begins. A sheet still
  cannot reach the story, because `#app` is not an ancestor of any `<dialog>`.
- **Playwright is Chromium and WebKit.** iOS/Safari behaviour is verified
  manually on the user's device; never claim a device check you did not run.
  WebKit has no CDP, so a real touch drag cannot be dispatched there: the
  sheet spec builds touch events from `document.createTouch`, which is the one
  API Safari still has, and keeps the real gesture for Chromium.
- **Persistence is best effort.** `navigator.storage.persist()` may return false;
  the Library shows a "keep your ZIPs" note. The e2e test forces denial.
- **Pair ids come from the publisher** (`data-pair-id`), not from us. Missing
  pairs become text-only blocks; chapters without pairs still render images.
- **Chapter labels** prefer NCX entries, then `Chapter N`, `Illustration`, or
  `Section N`. A file with a pair but no navPoint, sitting between two labelled
  files, is a continuation split: it is merged into the previous chapter,
  because generators drop continuation halves from the NCX (the Vietnamese
  sample's `index_split_013.html` is the second half of `Chương 13:`). Several
  unlabelled files in a row are genuine chapters and get numbers (the German
  sample's 17 novel chapters).
- **Chapters are picked from a sheet.** The top bar has no chapter select and
  shows no chapter label; `Chapters` opens `.chapters-dialog` with one
  `chapter-item` button per chapter, the current one marked. As in Apple
  books, a chapter's own heading is the only title on the reading screen; the
  bar never repeats it.
- **Words is a pair-first sheet, not a filter row.** Library → `Words` opens
  `.words-dialog` on one card per language pair (largest first, count, export
  date); opening a card pushes that pair's list inside the same dialog, with a
  `‹ Words` back link like the font list, search over headword/surface/gloss/
  book, status chips (`All`/`New`/`Learning`/`Exported`/`Known`) in a 3-column
  grid of 44 px pills, and one `Export N words as CSV` for that pair only.
  There is no merged all-languages list and no `<select>`. A row is a 44 px
  button that opens the word card: the pair's source with the captured word
  marked, its translation, the saved gloss, the note read per pair, and
  `Go to word`, which opens the book at that pair (chapter resolved by pair id,
  position saved). Back keeps the list's search and status. A deleted book
  leaves the card readable and refuses the jump. Export is still the only
  write; it marks the rows `exported` (a stored `known` survives). CSV is UTF-8
  with BOM, fixed Anki fields, notes joined per pair; the filename is
  `<src>-<tgt>-words-<yyyy-mm-dd>.csv`.
- **The reader meta line starts with the app version** (`v0.12.4 · vi → en ·
  4,803 pairs · …`) so a reported screenshot identifies the parser that
  produced it. Temporary diagnostics; remove it in the production build.
- **iOS can throw the first `indexedDB.open`** while a service worker swaps
  bundles. `boot` retries the settings read four times with backoff and
  `database()` forgets a rejected open, so the app never paints defaults over a
  stored record; before 0.11.1 it did, and the next setting change made that
  loss permanent. If settings ever look reset, read the `settings` record
  before trusting the screen (`settings-recovery.spec.ts` simulates the throw).
- **The reader opens at the cover chapter**; resume restores chapter + pair.
- **First paint:** `localStorage['duoreader.theme']` is read by the inline shim in
  `index.html`, which duplicates the three palette colours on purpose.
- **Font catalog:** `src/reader/fonts.json`; the default is `new-york`. Adding a
  font is a JSON edit; unknown stored ids normalize to the default.
- **One control height.** `--tap-target` (2.75rem / 44 px, Apple's minimum)
  sets every button, segment, row, and sheet action: the reading bar, library
  cards, chapter and font rows, the `Aa` choices, the learning segments and
  actions, `Done`, `Next chapter`, the base-form field, and the slider lane.
  Before 0.17.1 the bars and `Aa` choices were 40 px, the sheet actions 44, and
  the new learning segments 36 — three heights for one kind of control.
  `tests/e2e/control-heights.spec.ts` measures them all.
- **Reading shape is four choice rows, one disclosure.** `Display`,
  `Languages`, `Order`, and `IPA / Pinyin` live in the `Aa` sheet as rows of
  `aria-pressed`
  buttons (`choiceRow()` in `main.ts`), never `<select>`: the sheet owns its
  controls, so no native picker can be presented, wait, or open-then-close
  (0.12.6, `DESIGN.md` §20). `Display` is mirrored as
  `<html data-display>` and drives the column CSS; `Languages` is mirrored as
  `<html data-languages>`, which gates the second-language rule so a lone
  visible language stays primary; `Order` is mirrored as `<html data-order>`
  and decides whether `.tgt` (`source-first`) or `.src` (`target-first`) is the
  muted, 0.9em, rule-indented line — changing the order swaps the roles and
  re-renders, so no element carries stale formatting. `IPA / Pinyin` prepends
  a line inside `.src`, so it hides and reorders with the source and needs no
  visibility rule of its own.
  `appendLanguages`
  drops the hidden language and orders the rest, so hidden text never reaches
  the DOM. All four re-render in place and restore the scroll anchor. A choice
  change flushes its settings write immediately; the sliders stay debounced.
  `Font` is the one disclosure instead of a row of chips: a
  `Font  New York ›` button swaps the sheet body for a pushed list of faces in
  the same dialog (`#settings-font-list`), and picking one pops back (0.13.0).
  The two sliders are drawn (`appearance: none`, a 28 px knob on a 4 px track
  in a 44 px lane) because `accent-color` cannot size a thumb; `rangeFill()`
  paints the accent up to the knob. The sheet is chrome: `.settings-dialog`
  pins `--ui-font` (its `h2` too), and every row label is 0.9rem `--fg`;
  serif display faces belong to Library and chapter headings (0.13.1).
  Two columns appear when `.reader` (a `container-type: inline-size`
  container) is at least 40rem wide; paragraph mode widens `.reader` and
  `.topbar-inner` to 64rem together, because widening one alone misaligns the
  header.
- **A plain block borrows the pair contract.** A text-only block has no
  publisher pair, so the renderer registers it as a synthetic `Pair` with id
  `text:<chapter path>@<block index>`, `source` = the block text, and an empty
  `target`. It gets `data-pair-id` on the `.text-only` paragraph, the sheet is
  titled `Passage`, and the whole block is the annotated unit; the id is stable
  across reloads and re-imports of the same edition. In a chapter without
  pairs, text blocks also sit in `renderedBlocks`, so `topPairId`/`scrollToPair`
  resume a plain book by block; a jacket line in a paired chapter stays out of
  position tracking.
- **A tap is a word; the sheet has a segment for each.** A single tap resolves
  the caret to a pair, a side, and a word (`Intl.Segmenter`), and opens the
  sheet titled with the word on its `Word` segment (`Highlight word`, an
  editable `Base form` prefilled with the surface — or the saved lemma when the
  range was captured before; an untouched prefill stores no lemma — `Save`, the
  `Book gloss` when the edition carries one, and the word's own line as
  context); `Sentence` (or `Passage`) is the second segment, with `Highlight
  sentence`/`Highlight passage` and the note. Both panels stay in the DOM, so
  switching drops neither a typed note nor a base form, and `Remove note` only
  appears on the sentence segment. A tap that resolves no word has no segments
  and opens straight at the sentence/passage. Word marks are
  `<mark class="reader-word" data-annotation-id>`, so tapping one reopens its
  exact range and stored base form; sentence highlights and notes stay
  `reader-highlight`/`reader-note` and mark both lines. `pairTextMap` converts
  between a pair string and its DOM runs, a `<br>` contributes no DOM character,
  and a break may consume the producer's space. `Save` writes `vocabulary`
  (surface, optional user lemma, both sentences, language pair, gloss
  provenance) and `Saved ✓` is shown on reopen; a re-import keeps vocabulary,
  deleting the book keeps it too, while annotations and the edition glossary are
  deleted with it.
  The word lookup reads `[bookId, pairId]`, so a tap does not load the whole
  vocabulary. Book glosses are edition data (`glossary.json` in the package,
  DB `glossaries`), read-only until an explicit Save promotes one.
  `Intl.Segmenter` is not a Vietnamese lexicon: it returns `thích` and `nghi`
  separately, and a syllable alone can mean something else. For Vietnamese,
  the Word panel lists the adjacent words as chips (`‹ Tôi`, `nghi ›`); a chip
  extends the captured range and `Reset` returns to the tapped syllable. Most
  Vietnamese words are one or two syllables; a less common three-syllable term
  such as `hợp tác xã` takes two chips, and each further word one more. The row
  shows at most the previous word, the next word, and `Reset`, never a
  candidate list. There is no manual length cap. A saved range (exact first,
  otherwise the longest containing one) or an edition gloss (at most six
  word-like segments) containing the tap selects that whole range before the
  sheet opens, so `thích nghi` reopens from either syllable and the saved unit
  survives a re-import; a snapped range shows `Reset` in any language. Guessing
  compounds from a dictionary is deliberately not done: a wrong merge is worse
  than one extra tap. Offsets stay pair coordinates, so a mark or vocabulary
  record spans the spaces.
- **Learning marks repaint on close.** The sheet writes a highlight on tap and
  the note when it closes (`Done`, Escape, backdrop), but the chapter re-renders
  only after the dialog closes, so the story under a modal is never rebuilt
  while a thumb is on it. `Remove note` deletes a stored note at once. Marks
  are `<mark class="reader-highlight|reader-note|reader-word">` built by
  splitting text nodes; tapping any text resolves the pair by `data-pair-id`
  (sentence mode) or by `blockParagraph().ranges` (paragraph mode), and a tap
  after a non-collapsed selection is ignored. The sheet has no `<select>`; it
  inherits `DESIGN.md` §20. Annotations load per chapter through
  `by-book-chapter`: opening a book reads only the rendered chapter, and a
  chapter switch reads that chapter, so notes elsewhere never delay the open.
- **Inline runs are a whitelist, not HTML.** `i`/`em` → `em`, `b`/`strong` →
  `strong`, `br` → break; everything else contributes only text. Runs are
  stored on `Pair` only when a span carries markup, so old imports fall back to
  plain `source`/`target`; the target parses identically but BePub emits no
  markup there.
- **Paragraph ownership decides blocks.** The block is the element that
  directly owns `reader-pair` spans. A wrapper that holds paragraph elements
  (the Vietnamese sample's jacket `<div>` of `<p>`s) is descended into, so its
  paragraphs stay separate and its text-only lines are kept in order. Pairs
  nested inside a container that *itself* owns pairs still merge into one
  block; the producer should keep one container per paragraph. Content with no
  pair at all is split by `BLOCK_LEVEL` in `parse.ts` instead, one text block
  per `p`/`div`/`li`/heading, with `i`/`b`/`br` as runs and images in place —
  so a plain EPUB imported as-is reads paragraph by paragraph. Do not flatten
  such a container with `textOf`: `textContent` has no boundary between
  siblings and fuses them without even a space.
- **Killing a `vite preview` service** may surface "Supervised process failed
  with exit code 1"; that is the kill, not a bug.
- **Deployed app:** <https://sinuhe96.github.io/DuoReader/>; identity is shown on
  the Library screen as `v0.9.1 · build N · <commit>`, with `+` for a dirty tree.
- **The product is Linguet; the deployment path stays `/DuoReader/`.** The
  manifest `id`, `start_url`, and `scope` are all `/DuoReader/` and must not
  change: an installed WebAPK's identity is origin + `id` (falling back to
  `start_url`), so a new id would orphan the existing install instead of
  updating it. Storage names (`duoreader` DB, `duoreader.theme`) are identity
  too — renaming them loses every book and setting. Only the display strings
  (`name`, `short_name`, `apple-mobile-web-app-title`, `<title>`, the Library
  `h1`) carry the new name. iOS captures the home-screen icon and title when a
  shortcut is added and never refreshes them, so a rename there needs a
  remove-and-re-add; Android refreshes the WebAPK from the manifest.

## 6. Working agreement for agents

1. Read this file, then the relevant section of `DESIGN.md` or `LEARNING.md`
   before proposing a design.
2. Prefer the existing pattern over a new abstraction; one convention per concern.
3. Edit with the editor tool, not shell substitutions. Keep diffs small.
4. Verify with the narrowest check: `npx tsc --noEmit`, `npm test`, then
   `npm run test:e2e` only when the UI changed. Report exactly what ran.
5. Update the owning document when behaviour or a decision changes; keep
   `DESIGN.md` compact and push detail into topic documents.
6. Bump the version for user-visible changes (minor) or fixes (patch) and keep
   the lockfile in sync.
7. Commit messages are imperative and milestone-prefixed where a milestone
   applies (`M3: …`, `Add …`, `Mark … verified`). The user expects verified work
   to be pushed; pushing redeploys. Report every push with the app version from
   `package.json` (e.g. "v0.18.0"), so the deployed Library tag can be checked
   against it.
8. Never add tests that only assert wiring, echoes, or source text. Test
   contracts: normalization, migration, position, parsing, export.
9. Any command a human types follows `skill://user-facing-cli` (global skill).
   In practice: parse options independently of positionals, resolve relative
   paths against the case/output directory rather than silently against the
   cwd, accept the shortest form the docs show, print usage on `--help`, and
   fail with a named message instead of a stack trace. Shared grammar and path
   helpers live in `tools/lib/cli.ts`; import them instead of slicing `argv` in
   a new entry point.

## 7. Current state (2026-12-09)

- Version 0.28.1; display modes, inline runs, the three language modes,
  language order, IPA/pinyin, reading time, chapter sharing, and the L0–L2 Words
  screen and word card are in the app code; latest pushes may be ahead of the
  deployed build shown in the Library tag.
- 0.28.1 stops the reading screen from widening past a phone viewport. `body`
  is a two-row grid and both rows shared its implicit `auto` column, so the
  reading bar's nowrap book title set the column's min-content width; a long
  title (Mademoiselle Fifi's, 67 chars) made the bar and `#app` 674 px wide on
  a 375 px screen, and the viewport never scrolls, so the story was clipped at
  the right edge. The column is now `minmax(0, 1fr)` — the rule `.book-list`
  already carries — and the title ellipsizes inside the bar. `reader-width.spec.ts`
  pins it; the diagnostics export assertion now matches the version line's
  shape instead of the literal `0.28.0`, which is what failed the first
  deployment of the fix.
- 0.28.0 adds the diagnostics log. Three failures the reader reported never
  reproduced in CI, so the app now records its own evidence: a 400-entry
  in-memory ring in `src/log.ts` holding failures always and actions with their
  timings when `Aa` → `Diagnostics` → `Record actions and timings` is on,
  exported as `linguet-log-<stamp>.txt` with the build identity at the top. The
  level is a stored setting (`settings.diagnostics`); nothing is sent anywhere.
  `Chapter opened` and `Words opened` carry the chapter and deck size beside
  the milliseconds, which is what separated "the deck grew" from "the session
  accumulated work" in 0.27.1. `tests/log.test.ts` and `diagnostics.spec.ts`
  pin the levels, the export, and a reload.
- 0.27.1 fixes the two things that made the Words work feel slow, and one of
  them could wedge the sheet. **Rows are drawn in pages of 60.** The list built
  a button per word, and measured in WebKit a full build cost 130 ms with 20
  words, 320 ms at 800, and 700 ms at 2500 — inside a modal sheet, on a phone,
  and once per keystroke of the search field. A glossary chapter adds hundreds
  of cards in one tap, so this grew with use exactly as reported; it is now
  flat (120 ms at 2500). `Show N more` appends the next page, and the footer
  count and the CSV still cover the whole filtered deck. **The sheet closes on
  the gesture.** `Done` used to await the note's IndexedDB write before
  `dialog.close()`, and `closing` was never reset on failure, so a refused or
  stalled transaction left the sheet permanently unclosable — the reported
  "Done did nothing", and on iPad a busy tab that read as a crash. The note is
  still written; the repaint that shows its mark now waits for that write
  (`repaintWhenClean`) instead of the close waiting for it.
  `sheet-close.spec.ts` fails the write outright and asserts the sheet still
  closes; `words.spec.ts` pins the page boundary at 60 rows.
- 0.27.0 finishes L2. Three additions, all on existing stores (no DB bump):
  the word card's `Edit base form and annotation` disclosure writes `term`/`lemma`/
  `pos`/`entry` with `'user'` provenance and refuses a base form that would
  collide with another card's `vocabularyKey` in the deck by naming it; the
  pair list gains a book chip row only when the deck spans two or more books,
  and export follows that narrowing; and a glossary chapter renders
  `Add N to Words` above `End of chapter`, fed by blocks the parser marks
  `kind: 'glossary'` from a `glossary-entry` container class, deduped against
  the deck before the tap and written in one transaction
  (`saveVocabularyEntries`). Promoted cards are `new` with `glossSource: 'book'`.
  `tests/vocabulary.test.ts` covers the book narrowing and the batch plan,
  `tests/parse.test.ts` the glossary marking, `tests/storage.test.ts` the bulk
  write, and `words.spec.ts` all three surfaces in Chromium and WebKit.
- 0.26.0 gives the word card its first write besides Export. A `Status` row of
  three `words-chip` buttons (`New`/`Learning`/`Known`) saves through
  `saveVocabularyStatus` and keeps the record's `exportedAt`; `Exported` is
  never offered because the CSV writes it, so an exported but unreviewed card
  shows no pressed chip. The card's in-memory copy is updated too, so Back
  carries the new mark into the list without re-reading the store.
  A save that is not an update to an already-captured range now reads its deck
  (`listVocabularyForPair`, index `by-languages`) and matches on
  `vocabularyKey` (pair, side, case-folded `term`, `pos`); a match is a
  `mergeVocabularyEntry`, which moves the card's sentence, pair, and offsets to
  the new occurrence and fills a missing gloss or lemma while keeping the id,
  status, tags, `exportedAt`, `createdAt`, and any edited gloss. Unknown `pos`
  never merges with a known one. No DB bump: the index and the status field
  already existed. `tests/vocabulary.test.ts` pins the key and the merge,
  `tests/storage.test.ts` the deck read and the status write, and
  `words.spec.ts` the dedupe and a status surviving a reload, in Chromium and
  WebKit.
- 0.25.6 moves the reading bar out of the scroll pane and drops its blur. On
  iPad in landscape the bar sometimes vanished — its space stayed reserved,
  the story filled it — and a rubber-band pull brought it back; the reporter
  suspected page zoom above 100%. The bar was the only element that was both
  `position: sticky` inside the accelerated `#app` scroller and carried a live
  `backdrop-filter: blur(12px)`, so its top was recomputed every frame and a
  zoom re-rasterized it. `body` is now a two-row grid (`#chrome` + `#app`), the
  bar is `static` and opaque, and the sheet guarantee is unchanged (`#app` is
  still not an ancestor of any `<dialog>`). `scrollToPair`/`topPairId` and the
  three e2e specs that measured the bar's height now anchor on the pane's own
  top edge. Verified in Chromium and WebKit. Device-verified on iPad in
  landscape on 2026-12-07: a pull-down no longer moves the bar at all, which
  was the mechanism that used to expose the lost paint. The original
  disappearance is intermittent, so a single clean session cannot prove it
  gone — a recurrence would no longer be this bug.
- 0.25.5 stops a single-language screen from declaring a language it does not
  contain. `.reader` was tagged with the book's source unconditionally, so
  `Translation only` presented an English page labelled `de`; the iOS
  Accessibility Reader showed it blank, because the declared language had no
  text. `renderReader` now computes one `primaryLang` (`Order` and `Languages`
  decide which line leads) and puts it on both `.reader` and `<html>`. The
  per-line `lang` tags were never wrong — external apps that read the shared
  text always got the right language. `language-tags.spec.ts` asserts the
  declared language is always one the DOM renders, across both modes, both
  orders, in Chromium and WebKit. Known limit unchanged: an OS page reader
  speaks a bilingual page in one voice and does not reliably switch at the
  second `lang` boundary; sharing the chapter (§22) is the correct single-
  language path.
- 0.25.4 fixes chapter extraction for editions whose XHTML uses self-closing
  head tags. `tools/text/html.ts` parsed with the HTML content type, where
  `<title/>` never closes and swallows the body: *Anton Taucht Ab* listed six
  real NCX chapters and 19 spine documents but every `extract` reported
  `0 units`, while `epub-images` on the same chapter found no image either.
  `tools/lib/xhtml.ts` parses `application/xhtml+xml` first and falls back to
  the HTML parser only for a document that is not well-formed; the text reader,
  the image extractor, and the align adapter all use it. Prose sitting directly
  in a `<div>`/`<section>` without a `<p>` (`div.normal` throughout Anton)
  becomes a paragraph, matching `src/reader/parse.ts`. `extract --list` prints
  chapter titles and hrefs, and a document that yields no blocks is now an
  error instead of an empty skeleton. Verified: Anton `d_006` 71 units/753
  words/2 images, `d_012` 121 units/1077 words, `d_020` 110 units/933 words;
  Fable chapters unchanged (`text.test.ts`, `epub-images.test.ts`,
  `alignment.test.ts`).
- 0.25.3 moves argument grammar and path resolution to `tools/lib/cli.ts`.
  Options may appear anywhere, `--name=value` equals `--name value`, `--`
  ends option parsing, and `--help`/`-h` prints usage; unknown options and
  missing values are errors. A bare filename resolves in the case directory,
  an absolute or already-existing path stays as typed. `readText`/`readJson`
  name the file and distinguish missing from malformed; section splitting
  strips a BOM and accepts CRLF. `tests/cli.test.ts` covers the grammar and
  paths; the text CLI spawn test still covers the shortest command. Human-facing
  tools follow `skill://user-facing-cli`.
- 0.25.2 makes `npm run text` parse options as options. `apply <case>
  --target de` no longer opens a file named `--target`; the rows path defaults
  to `<case>/rows.jsonl`, a bare name resolves inside the case, and the rows
  path alone is accepted. One paste may hold `rows.jsonl`,
  `vocabulary.jsonl`, and `refrains.jsonl` sections marked by their filename;
  a section fills the channel while `extract`'s empty file sits beside the
  skeleton. The Bear and the Bee built from a combined paste as
  `out/books/the-bear-and-the-bee-de.zip` (`book-78ee82365431`, 62 translated
  units, 12 glossary terms, 8 images), parsed back as two chapters with 75
  pairs; one warning, the source's `especially` emphasis, which has no target
  quotation to land on. `text.test.ts` spawns the CLI for the no-rows case.
- 0.25.1 fixes the document language a page reader picks its voice from. The
  shell shipped `<html lang="en">` and never changed it, so iOS `Speak Screen`
  and Safari `Read Aloud` read a Vietnamese or German chapter in an English
  voice — the per-line `lang` tags were right, but they only apply to a reader
  that switches voice per element, which the OS readers do not. `renderReader`
  now sets `documentElement.lang` to the primary visible line's language
  (`Languages` and `Order` decide which line that is, so a translation-only
  book speaks the translation) and `renderLibrary` puts it back to `en`. The
  chapter's chrome — the version/pairs meta line, parser warnings, `End of
  chapter` — is tagged `en` and `aria-hidden`, so it never reads as story text.
  `language-tags.spec.ts` pins the document tag on the shelf, in the reader,
  and after returning, plus the per-line tags, in Chromium and WebKit. Device
  check confirms sharing itself on iPhone (ElevenReader reads both languages
  correctly; the OS page reader cannot, which is why the tag matters).
- 0.25.0 lets a chapter leave the app as plain text: the reading bar's share
  glyph opens a sheet offering the chapter in one language at a time (source or
  translation), `navigator.share` hands it to the system share sheet so an
  external TTS reader can read it aloud, and a device without the share sheet
  copies it instead with a visible note. `chapterText` in
  `src/reader/share.ts` is the contract: one paragraph per block, translation
  skips pairs the edition never translated, IPA/pinyin excluded (a
  pronunciation key is not prose), images dropped. One language per share
  because a voice reads one — reading both would double the audio.
  `share.spec.ts` covers the payload, the glyph bar at 390 px, and the
  clipboard fallback in Chromium and WebKit; `sheet-scroll.spec.ts` gains the
  share sheet. Device-verified on iPhone on 2026-12-07: both languages of a
  bilingual book reach ElevenReader through the share sheet, each read in the
  language picked. The OS Accessibility Reader is the known gap — it speaks a
  mixed page in one voice and does not switch at the second `lang` boundary
  (`DESIGN.md` §22), which is why share-as-text is the recommended path.
- 0.21.0 renames the product to **Linguet** with the description
  "Your offline-first bilingual reading companion" and replaces every PWA icon
  with the generated set: `public/icons/icon-<size>.png` (72–512, `any`),
  `public/icons/maskable-icon-<size>.png` (192/384/512), four
  `public/apple-touch-icons/*.png`, and `public/favicon/{favicon-16,32,48.png,favicon.ico}`.
  The manifest keeps `id`/`start_url`/`scope` at `/DuoReader/` and `orientation: any`
  (the app has a landscape two-column layout), and keeps the app's own
  `#faf8f4` chrome colours rather than the generator's `#d9e8ed`/`#ffffff`.
  Dark icon variants are not copied: a manifest cannot select an icon by
  colour scheme, so they would ship unused. No splash images were provided, so
  iOS still uses its own launch screen.
- 0.20.1 splits the grace minute by how a session ends. Every scroll, pointer
  press, and key press is reading activity, so a `Library` tap ends the session
  at the exact measured span with no extra minute; only an idle end (app
  hidden, screen off, page dismissal) adds one minute to the last recorded
  interaction. E2E covers both: a 1.2 s visit ended by `Library` shows
  `Today · 1 min`, and a 1.2 s span ended by `pagehide` stores 120 s.
- 0.20.0 adds reading-time tracking. A session starts when a chapter is painted
  and ends on Library, another book, a hidden app, or page dismissal; the credit
  is the span to the last interaction, rounded up to whole minutes plus one
  grace minute for an idle end. A one-minute checkpoint limits crash loss. The
  Library card shows `Read N min` and the shelf shows
  `Today · N min`. DB v7 adds `reading` (per book, kept by re-import, deleted
  with the book) and `readingDays` (local date, kept after deletion). Pure rules
  live in `src/reader/reading-time.ts`; `reading-time.spec.ts` covers
  accumulation, reload, deletion, and the idle-leave case in Chromium and
  WebKit.
- 0.19.1 lets a Vietnamese word span syllables. `Intl.Segmenter` returns
  syllables, so in Vietnamese the Word panel lists the adjacent words as chips
  (`‹ Tôi`, `nghi ›`); one tap extends the captured range and `Reset` returns
  to the tapped syllable. Two syllables is the common Vietnamese word; a less
  common three-syllable term such as `hợp tác xã` takes two taps. The row holds
  at most previous, next, and `Reset`, and manual extension has no length cap.
  A saved range (exact first, otherwise the longest containing one) or an
  edition gloss (at most six word-like segments) containing the tap selects the
  whole range, so reopening `thích nghi` from either syllable keeps the phrase;
  the context line marks it. The extension test saves, reopens without a mark,
  and reloads in Chromium and WebKit. No dictionary guess is involved.
- 0.19.0 makes a saved word a card. Tapping a row shows the pair's source with
  the word marked, its translation, the gloss, and the pair's note, plus
  `Go to word`, which opens the book at that pair (chapter by pair id, position
  saved); `‹ German → English` returns with search and status intact. A deleted
  book leaves the card readable and refuses the jump. `chapterForPair` in
  `position.ts` resolves pair ids (text passages included),
  `listPairAnnotations` reads one pair's note, and `words.spec.ts` pins the
  card, note, back, and jump in Chromium and WebKit.
- 0.18.0 ships L2's Words screen. Library → `Words` opens one card per language
  pair; a card pushes that pair's list with search, status chips, and
  `Export N words as CSV`. The CSV is UTF-8 with BOM in the fixed Anki field
  order (notes joined per pair), named `<src>-<tgt>-words-<yyyy-mm-dd>.csv`, and
  marks the exported rows `exported` while a stored `known` survives. Grouping,
  search, counts, and CSV live in `src/reader/vocabulary.ts` as pure functions;
  `words.spec.ts` covers pair separation, export, and a reload in Chromium and
  WebKit. Per-word edit, the book filter, lemma+POS dedupe, and `Add all` remain
  L2 remainder.
- 0.17.4 stores the language pair (`sourceLang`/`targetLang`) on every
  vocabulary record and indexes it as `by-languages`, because one reader holds
  books in several pairs and a record outlives its book. DB v6 backfills old
  records from their surviving book; a record whose book was already deleted
  becomes `und`/`und` and stays out of every language group. The Words screen,
  its lemma+POS dedupe, and its CSV export stay within one pair (shipped
  0.18.0); L1's sheet is unchanged. Unit tests cover the v5→v6 backfill and the
  `by-languages` query.
- 0.17.3 separates paragraphs in paragraph mode by `1.6em` of the reader's
  type instead of the pair rhythm's fixed `1.5rem`. In a single-language
  column the 24 px gap sat under 27 px lines and the paragraphs fused; the
  `em` gap is about one blank line and grows with `Text size`. Sentence pairs
  keep `1.5rem`. `display-modes.spec.ts` measures the gap against the line
  box.
- 0.17.2 prefills the word sheet's `Base form` with the tapped word (or the
  stored lemma on a captured range), so editing a stem is trimming, not
  retyping. Saving that prefill untouched stores no lemma — the field is an
  edit affordance, not a claim about the headword. The target-word e2e pins
  both halves.
- 0.17.1 gives every control one height: `--tap-target` (2.75rem / 44 px,
  Apple's minimum) replaces the literals, so the reading bar, library cards,
  chapter/font rows, `Aa` choices, learning segments and actions, `Done`, and
  the slider lane all measure 44 px. Before, bars and `Aa` choices were 40 px
  and the new learning segments 36, while the sheet actions were 44.
  `control-heights.spec.ts` measures each group in Chromium and WebKit.
- 0.17.0 splits the learning sheet into two segments, an Apple-style segmented
  control: a word tap opens on `Word` (the word is the sheet title, plus its
  line as context, the editable base form, the book gloss, `Highlight word`,
  `Save`) and `Sentence` carries both lines, `Highlight sentence`/`Highlight
  passage`, and the note — so neither job scrolls past the other. The row is a
  `role="tablist"` of `role="tab"` buttons (no `<select>`, `DESIGN.md` §20),
  arrow/Home/End move between them, both panels stay in the DOM so a typed note
  or base form survives a switch, and `Done` saves the note from either
  segment. `Remove note` appears only on the sentence segment. A tap that
  resolves no word has no segments and opens straight at the sentence/passage.
  E2E covers both segments in Chromium and WebKit.
- 0.15.0 starts the learning layer with L0: a single tap on a sentence opens the
  learning sheet; `Highlight` and `Note` write `annotations` (DB v3) and the
  chapter repaints when the sheet closes. Sentence mode marks both lines;
  paragraph mode marks the pair's range inside the joined paragraph. Verified
  in Chromium and WebKit e2e (`annotations.spec.ts`, `state-contract.spec.ts`,
  `sheet-scroll.spec.ts`); device check pending.
- 0.15.1 removes the redundant `Save note` button: `Done` saves the note, and a
  `Remove note` button (shown only when one is stored) deletes it. Chromium and
  WebKit e2e cover both paths.
- 0.15.2 makes a plain EPUB annotatable. Each text-only block becomes a
  synthetic pair (`text:<chapter path>@<block index>`, the block text as its
  source), so tapping it opens the sheet titled `Passage`; highlight and note
  cover the whole block and persist. Text blocks also anchor the reading
  position in a chapter without pairs. E2E covers the sheet and a reload in
  both engines; a note on one paragraph leaves its neighbours clean.
- 0.15.3 makes note loading scale with the chapter, not the book: DB v4 adds
  the `by-book-chapter` index, `openBook` reads only the resolved chapter, and
  a chapter switch reads that chapter's notes. A book with thousands of notes
  elsewhere no longer pays for them on open. v3→v4 keeps existing annotations;
  the e2e switches chapters and finds each chapter's mark.
- 0.16.0 ships L1 word capture. A tap maps the caret to a pair, side, and word
  with `Intl.Segmenter`; the word sheet offers an editable base form, `Book
  gloss` when the edition carries one, `Highlight word`, and `Save` to
  vocabulary, while the sentence/passage highlight and note stay in the same
  sheet. Word marks are ranged `<mark data-annotation-id>` elements; tapping
  one reopens the exact captured word. DB v5 adds `vocabulary` and
  `glossaries`; the parser reads optional `glossary.json`; a re-import keeps
  vocabulary, while deleting a book keeps vocabulary and drops its annotations
  and glossary. Verified by 14 annotation and 3 state-contract e2e tests in
  Chromium and WebKit plus unit tests for segmentation, mapping, gloss
  matching, parsing, and storage.
- 0.13.0 reshaped the `Aa` sheet after Apple Books' theme sheet: `Font` is a
  `Font  New York ›` disclosure that swaps the sheet body for a pushed list of
  faces (`#settings-font-list`, back link `#settings-font-panel`'s
  `‹ Reading settings`, `Done` outside both panels), and both sliders are drawn
  with a 28 px knob in a 44 px lane, so the thumb is easy to catch. The sheet's
  content dropped from 908 px to 800 px; it fits a 390×844 box, while an
  iPhone 13 browser viewport (664 px) still scrolls it by ~170 px. Device check
  on 2026-11-20: the font row opens instantly and the pushed list is a clear
  improvement over ten chips; the larger slider thumb is easier to catch.
- 0.13.1 made the sheet one type system: `.settings-dialog` pins `--ui-font`
  (headline included) and every row label — `Display` through `Text size` — is
  0.9rem `--fg`; values stay muted. The serif display face now belongs only to
  Library and chapter headings. Cosmetic; no behaviour changed. Device check on
  2026-11-20: the sheet's type reads consistently; it still scrolls slightly,
  accepted for now (see the known gap).
- `Text size` now tops out at 28 px (was 24): `FONT_SIZE_MIN`/`FONT_SIZE_MAX`
  in `src/reader/settings.ts` are the one range `normalizeSettings` clamps and
  the `Aa` slider spans, and `tests/e2e/text-size.spec.ts` pins the knob
  reaching 28 px and the pair rendering it. Stored 16–24 values are untouched,
  so no migration. 28 px is about 21 pt in the CSS reference (96 px/in) and
  about 13 pt on a 460 ppi iPhone.
- 0.24.1 makes the translator prompt's output unambiguous. The prompt now
  names the returned file `rows.jsonl` (it used to reuse the input name
  `translations.jsonl`), asks each returned file to start with a line that is
  exactly its name so a paste splits mechanically, and asks for
  `refrains.jsonl` only when it has lines. The row, not the sentence, is the
  alignment unit: the app pairs the whole row, the extractor already emits
  rows holding several sentences, and the prompt asks for the same rows and
  the same quoted passages inside each one instead of a sentence count. A
  Haiku 5.5 run on *The Oak Tree* returned bare unlabelled blocks under the old
  wording; with the named blocks it built
  `out/books/the-oak-tree-en-de.zip` (`book-ae6a07dbe7e3`, 29 story pairs + 11
  glossary pairs, 10/10 emphasized ranges).
- 0.24.0 adds `npm run text`, the plain-text translation toolchain
  (`tools/text/`, contract in `TEXT.md`). `extract <epub> "<chapter>" <dir>
  --target de` writes `skeleton.json` (typed blocks, plain-text units, emphasis
  metadata, refrain table), a line-aligned `translations.jsonl`, the
  `prompt.md` the translator is given, a `refrains.jsonl` whose source side is
  already written, and an empty `vocabulary.jsonl`; `apply
  <dir> <rows> --target de` re-applies emphasis from the translation's own
  quotation marks (per-language table in `tools/text/quotes.ts`) and confirmed
  refrains, writes `chapter.xhtml`, and reports every unit that stayed plain
  or untranslated. Formatting is never carried in the translated text: a
  source `<em>` becomes `rule: "quote"` when it sits inside a quotation,
  `"refrain"` when it is a repeated refrain, and `"manual"` otherwise (dropped
  and reported). `<p>`/headings/list items/blockquotes keep their block type,
  `<br />` ends a unit and is re-emitted, and `<u>`/`<sup>`/`<a>`/`<ruby>`/
  style attributes are dropped. Sentence cuts never fall inside an open
  quotation, so one speech is one unit. `apply` refuses to write on row ids
  that are not in the skeleton, duplicate ids, markup or newlines in a
  translation, unbalanced target quotations, or a confirmed refrain with no
  wording (`--force` overrides and records it). Two Fable Cottage chapters
  extract clean: *The Little Red Hen* (64 units, 43 `em`, 8 images, 3
  refrains) and *The Oak Tree* (29 units, 10 `em`, 6 images, 0 warnings); an
  identity round trip of *The Oak Tree* reproduces all 10 emphasized ranges
  exactly, and 36 unit tests cover the quote scan, unit cuts, mark rules,
  refrain table, render rules, validation, and archive binding.
  `npm run text -- build <dir> <rows> --target de` emits an importable ZIP
  through `emitBook` (`tools/text/bind.ts`): one `reader-pair` per unit, the
  re-applied `<em>`/`<strong>`/`<br />` inside `reader-tgt` only, and images
  copied from the source edition. The old model JSON's `key_vocabulary` became
  its own channel, `vocabulary.jsonl` (`{"source","target","note"}`, one term
  per line): a term has no unit id, so it cannot ride the rows; `extract` seeds
  an empty file only when none exists, `validateVocabulary` rejects duplicate
  headwords, and `build` appends a `glossary.xhtml` chapter (a title pair, one
  pair per term, the note after the target in parentheses, heading from the
  `vocabularyName` table in `emit.ts`). A partial German build of *The Little
  Red Hen* parses back through `parseBePubZip` as two chapters with its
  emphasis and glossary intact, so the translated path needs no reader change.
  `prompt.md` (`tools/text/prompt.ts`) is the translator contract: the output
  files with their exact line shapes, six to twelve glossary entries, and a
  silent verification list. It deliberately carries **no row count** and does
  not claim ids are contiguous — the model is told to read `translations.jsonl`.
  `--brief <file>` appends language expertise (`tools/text/briefs/de.md`: A1–A2,
  verb final in *weil*/*dass*/*wenn*/*ob*, no Plusquamperfekt/Konjunktiv
  I/passive/genitive, real umlauts and ß, German quotes, pronoun gender); level
  and variety are instructions, not archive fields. The source side of a pair
  keeps the edition's own emphasis: `bind.ts` paints the marks' exact offsets
  into `reader-src` runs with edge spaces intact, so the runs concatenate back
  to the pair text, and the emitter's `strong` wrapper survives a run list.
  `build --out <zip>` names the archive (EN_FR and EN_DE do not collide) and
  `refrains.jsonl` sits beside the skeleton and is read by `extract`,
  `apply`, and `build` automatically (`--refrains` overrides); a non-empty
  target confirms the phrase, an empty one is a deliberate skip that the report
  names. The vocabulary presence check accepts a citation form when any
  of its words occurs as a stem (`a worm` in `worms`), because article-bearing
  and inflected forms are the normal case; the report groups formatting
  warnings by their full message, so the phrase that failed is visible. A
  heading's unit now carries `role: "title"` (the prompt already promised it)
  and `build` labels the chapter with that row's translation, not the source
  NCX title.
- 0.23.0 makes story setup tool-driven. `npm run story -- <dir> [--epub <file>
  --chapter "<NCX title>"]` writes a draft `book.json`: it infers source/target
  and title fields, uses the model's `p` or groups into 4-sentence paragraphs,
  spreads images, and picks vocabulary labels; `--force` replaces an existing
  manifest. `npm run epub-images` accepts the human NCX title (or an href) and
  `--list` prints titles and hrefs, so the coded filename is no longer needed.
  `npm run book` points at `npm run story` when `book.json` is missing. Unit
  tests cover title lookup and draft inference; *The Wind and the Sun* was
  scaffolded from scratch and imported in Chromium (49 pairs, 8 images).
- 0.22.1 tags IPA with the source language's registered `fonipa` variant
  (`fr-fonipa`) instead of the language-neutral `und-Latn`; pinyin remains
  `zh-Latn`. The archive string, fonts, and rendering are unchanged.
  `ipaPinyinLang` is pure and unit-tested.
- 0.22.0 renames the pronunciation field to **IPA / Pinyin** everywhere: the
  archive attribute is `data-ipa-pinyin` (legacy `data-pinyin` still read),
  `Pair.ipaPinyin`, the setting `ipaPinyin` (legacy stored `pinyin` migrates
  on load), the builder's `ipa_pinyin_field` / `stories[].ipa_pinyin`, and the
  `Aa` row `IPA / Pinyin` with id `#settings-ipa-pinyin`. The line keeps a
  dedicated sans stack because reading faces may lack pinyin tone marks and
  IPA Extensions; the reading-font choice does not affect it. The builder
  emits the new attribute, so rebuilding an older collection yields a new
  `book.id`; the parser still reads `data-pinyin` from imports made before
  this release.
- Pinyin shipped in 0.12.0 as the (now renamed) `IPA / Pinyin` row in the `Aa`
  sheet: `Off` by default, `Above source` draws one muted line per annotated
  sentence from an optional `data-ipa-pinyin` attribute on the `reader-src`
  span (`DATA-FORMAT.md` §4). Paragraph mode joins a block's IPA/pinyin with
  one space; the line lives inside `.src`, so it hides with the source and
  follows `Order`. Archives without the attribute are unaffected, so no
  re-import is needed for them; an archive gains a line only when its producer
  emits the attribute. Per-character ruby is not implemented.
- 0.12.1 keeps a long library title inside its card (one-line ellipsis) and
  bounds the card buttons to 4.5–8rem, so the `Delete` button can no longer sit
  off-screen on an iPhone. Verified in Chromium at 390 and 900 px; re-check on
  the device after the push.
- 0.12.2/0.12.3 patched the sheet gesture with events and did not fix it:
  `overflow: hidden` on `<html>` cannot stop an iOS pan, and the `touchmove`
  guard let the gesture through whenever the sheet overflowed. 0.12.4 fixes it
  structurally: the viewport never scrolls, `#app` is the app's only scroller,
  and the sheet's scroll chain stops at a viewport that cannot reach the
  story. The reader no longer scrolls under the `Aa` sheet, and a drag that
  starts anywhere on the slider's track moves it. Pinned by
  `tests/e2e/sheet-scroll.spec.ts`, which now runs in Chromium and WebKit;
  contract in `DESIGN.md` §20. Device check still pending.
- 0.12.5 removed the sheet's backdrop blur and switches the bar's blur off
  while a sheet is open. 0.12.6 then removed every native `<select>` from the
  sheet: the six pickers became choice rows of `aria-pressed` buttons
  (`choiceRow()`, segments and typeface chips), because on iOS 26 the picker
  took about a second to finish presenting — its shadow arrived late even
  after the filters were gone — and the first tap sometimes opened it and
  closed it again. The reader-facing result is one tap, no picker; the rows'
  ids (`#settings-display`, `-languages`, `-order`, `-ipa-pinyin`, `-font`,
  `-theme`) are unchanged except the pronunciation row renamed in 0.22.0, and
  `tests/e2e/sheet.ts` picks options by their
  visible label. Verified in Chromium and WebKit (full suite); device check on
  2026-11-19 confirmed the controls are instant, at the cost of a sheet that
  now scrolls on a phone (see the known gap below).
- The story toolchain is in place: `stories/sima-guang/` (the adapted
  `司马光砸缸` story, 30 aligned zh/en sentences with IPA/pinyin, 13 glossary
  entries, one illustration) builds with `npm run book -- stories/sima-guang`
  into a two-chapter ZIP (story + `词汇 · Vocabulary`, 45 pairs, 1 image).
  Verified by importing that ZIP in Chromium: title pair, illustration,
  IPA/pinyin above every sentence, the chapter sheet, and the two-column
  glossary all render. The pinyin line is device-verified on 2026-12-02; the
  rest of the ZIP was checked in Chromium only. The prompt fields the builder
  relies on (`p`, sentence `ipa_pinyin`) are documented in
  `stories/README.md`.
- `stories/little-red-hen/` is the first non-Chinese collection: 54 fr/en
  pairs with IPA, 11 paragraphs, 8 illustrations extracted from
  `test_data/Fable Stories.epub` with `npm run epub-images`. The French is the
  source because the JSON carries its `ipa`; the English is the target even
  though it is the historical original. `book.json` maps
  `title_fr`/`fr` as source, `title_en`/`en` as target, and
  `ipa_pinyin_field: "ipa"`. Its IPA line is device-verified on 2026-12-02.
  Rebuilding either collection after the attribute rename is a new edition id;
  the reader still accepts the old `data-pinyin` attribute.
- `stories/the-oak-tree/` is the second fr/en collection and the end-to-end
  check that the tools need no changes: `npm run epub-images` extracted six
  illustrations from the same *Fable Stories* EPUB, and `npm run book` built
  29 sentence pairs with IPA, 9 paragraphs, and an 11-entry
  `Vocabulaire · Vocabulary` chapter (42 pairs total, `book-f075c910f10e`).
  Imported in Chromium at 390×844: title pair, 29 IPA lines above the French,
  all six images at their anchors, the chapter sheet, and the glossary render;
  the IPA span is `lang="fr-fonipa"`. Not device-verified.
- `stories/the-bear-and-the-bee/` is the first Spanish/English collection:
  39 pairs in 12 paragraphs, 8 illustrations from *Fable Stories*, and a
  10-entry `Vocabulario · Vocabulary` chapter (51 pairs total,
  `book-3774d91a0110`). The model JSON has no pronunciation field, so no
  IPA/pinyin line is emitted. Imported in Chromium at 390×844: title pair, all
  eight images at their anchors, both chapters, and the glossary render. Not
  device-verified.
- The top bar offers `Chapters`, a share glyph, `Aa`, `Library`; the chapter
  list is a sheet (`chapters.spec.ts`), so the reading screen names no chapter
  and an in-text heading never appears twice. Shipped in 0.11.0; the share glyph
  joined in 0.25.0 (below).
- Storage ownership is now written down and pinned (`DESIGN.md` §19,
  `state-contract.spec.ts`): a re-import keeps all eight reader settings and the
  reading position, and a position resolves by pair id before chapter index.
  Deleting a book removes its content, images, and position but never the global
  settings, so a delete followed by an import starts at the cover by design.
- Plain (untranslated) EPUBs import as-is since 0.10.0: a chapter container is
  split at HTML block elements, so paragraphs, headings, and list items stay
  separate, and their `i`/`b`/`br` runs and inline images survive. Before that
  a plain book rendered one fused block per container. Existing plain imports
  need a re-import.
- Two sample archives verified in `test_data/` (both gitignored): German
  (1,877 pairs) and Vietnamese (4,803 pairs, 588 images, 19 chapters after the
  0.10.1 continuation merge, NFC text). Both reproduce their
  `bilingual-paragraph.epub` exactly. The Vietnamese jacket wrapper exposed a
  block-splitting bug fixed in 0.9.1. 0.10.0 recovers its five untranslated
  paragraphs that carry an inline image (text-only blocks 3 → 8).
- M0–M3 complete and device-verified: import, offline library, reading loop,
  resume, typography, themes, fonts, system theme, persistent-storage request.
- M4 page mode postponed; scroll mode is the accepted reading mode.
- Display modes: sentence-by-sentence (default) and paragraph-by-paragraph
  shipped in 0.6.0 via a `Display` row in the `Aa` sheet — stacked in the
  current vertical flow on phones, two columns once the reader column reaches
  40rem. Device-verified on iPad and iPhone on 2026-11-16: side by side in
  landscape, stacked after rotating to portrait (`DESIGN.md` §18, data
  contract in `DATA-FORMAT.md`).
- Language modes and order shipped in 0.8.0 as the `Languages` and `Order`
  rows; `Languages` gained `Translation only` in 0.9.0, where the target is
  promoted to body size. All apply to sentence and paragraph mode, and the
  choices survive a reload. Device-verified on iPad and iPhone on 2026-11-16:
  in side-by-side layout a single remaining language promotes to reading size,
  and `Translation first` combines correctly with `Source only` and
  `Translation only`.
- Inline runs shipped in 0.7.0: italics, bold, and line breaks render in both
  modes; books imported earlier need a re-import to gain them.
- Learning layer: L0 shipped in 0.15.0 (sentence highlights and notes); L1 in
  0.16.0 (word capture, vocabulary, edition glosses); L2's Words screen and
  Anki CSV in 0.18.0. The L2 remainder, review, and TTS–AI are next in
  `LEARNING.md` §6.
- Source alignment has a first working case: `ALIGNMENT.md` fixes the contract
  and `npm run align -- out/align/seagull/case.json` builds *The Story of a
  Seagull…* (English OCR PDF → Vietnamese EPUB). Part One, chapters 1–9:
  502 content pairs, 41 flagged, 2 source-only, 0 parser warnings. The English
  file is a 54-page scan; OCR is Windows-only. `review.json` plus
  `review-prompt.md` export hard paragraphs for an external LLM/human; a
  validated `decisions.json` applies the chosen grouping deterministically.
  There is no built-in provider or API key.
  Part Two's 86-case review was run with Haiku and a matched GPT-6 Luna
  subagent: Haiku 68 keep / 14 edit / 4 human, Luna 69 / 15 / 2, 73/86 action
  agreement and 5 exact edits. Use Haiku as the primary reviewer and Luna as a
  second opinion; both need dedupe, regroup validation, and human adjudication
  before applying. `ALIGNMENT.md` §10 records the comparison.
  The generated book was imported in Chromium at 390×844; chapter sheet,
  source/target styling, and a source-only gap render. Vietnamese diacritics
  look decomposed in the Windows Chromium profile with the existing Vietnamese
  sample too, so that is a font/environment artifact, not a data defect.
- Bilingual editions in one EPUB are supported by the `epub` adapter's
  `layout`/`side`/`pair_selector`/`selector` fields (`ALIGNMENT.md` §6). Three
  cases are built: *Le Petit Prince* (Kentauron dual-language, paired
  `div.two-col`, 1,514 pairs, 76 flagged, 0 gaps after the Haiku review applied
  `decisions.json` (3 regroups, 73 kept)), *Mademoiselle Fifi and Other
  Stories* (e-artnow bilingual, separated French/English halves sliced by
  `start_chapter`, 2,094 pairs, 684 flagged, 220 gaps), and *Sarrasine*
  (PublishDrive bilingual, one content document alternating blue English
  paragraphs and bare French paragraphs, `layout: "alternate"`, 705 pairs, 47
  flagged, 0 gaps after the Haiku review applied 37 decisions (36 kept, 1
  regroup)). The first pass flags pairs that span a paragraph boundary or have
  a poor length ratio; the review pass resolves them. The generated ZIPs
  are in `out/books/` (gitignored).
- Known gaps: archive entry-count and decompressed-size caps from `DESIGN.md` §9
  are not implemented; Playwright covers Chromium, not iOS; bare text inside a
  pair container is still dropped (whitespace only in the sample); the `Aa`
  sheet still scrolls on an iPhone browser viewport (664 px) — its content is
  800 px, so about 170 px is below the fold, though it fits a 390×844 box. The
  font row's pushed list removed the 199 px of chips (`DESIGN.md` §18
  Control); the rest is deferred — the next step is the same treatment for the
  four choice rows; the device check of 0.12.6 confirmed the controls are
  instant.
