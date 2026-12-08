import './styles.css';
import { registerSW } from 'virtual:pwa-register';
import { BUILD_INFO, formatBuildTag } from './build-info';
import {
  clearLog,
  formatLog,
  installLogCapture,
  logAction,
  logEntries,
  setDetailedLog,
} from './log';
import { fontStack, READER_FONTS } from './reader/fonts';
import { markTextRange } from './reader/marks';
import { parseBePubZip } from './reader/parse';
import { blockParagraph, ipaPinyinLang, paragraphIpaPinyin, type PairRange } from './reader/paragraph';
import { chapterForPair, firstPairId, progressAt, textPairId } from './reader/position';
import { chapterText } from './reader/share';
import {
  formatReadingTime,
  localDateKey,
  READING_GRACE_MS,
  sessionReadingMinutes,
} from './reader/reading-time';
import {
  adjacentWords,
  countWords,
  extendWordRange,
  glossAt,
  glossSpanAt,
  pairTextMap,
  wordAt,
} from './reader/words';
import {
  DEFAULT_SETTINGS,
  DISPLAY_MODES,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  IPA_PINYIN_MODES,
  LANGUAGE_MODES,
  LANGUAGE_ORDERS,
  normalizeSettings,
  resolveTheme,
  THEMES,
  THEME_COLORS,
  THEME_HINT_KEY,
} from './reader/settings';
import {
  ImportError,
  type Annotation,
  type AnnotationKind,
  type Book,
  type Chapter,
  type InlineRun,
  type InlineStyle,
  type Pair,
  type ReaderSettings,
  type ReadingPosition,
  type ReadingTime,
  type VocabularyEntry,
  type VocabularyStatus,
} from './reader/types';
import {
  addReadingTime,
  deleteAnnotation,
  deleteBook,
  ensurePersistent,
  findVocabularyEntry,
  findVocabularyEntryAt,
  getPosition,
  getReadingDay,
  listBookAnnotations,
  listChapterAnnotations,
  listBooks,
  listPairAnnotations,
  listPositions,
  listReadingTimes,
  listVocabulary,
  listVocabularyForPair,
  loadBook,
  loadSettings,
  markVocabularyExported,
  saveAnnotation,
  saveBook,
  savePosition,
  saveSettings,
  saveVocabularyEntries,
  saveVocabularyEntry,
  saveVocabularyStatus,
  type LibraryBook,
} from './storage/library';
import {
  deckBooks,
  filterVocabulary,
  findDuplicateVocabulary,
  groupVocabulary,
  languageName,
  mergeVocabularyEntry,
  pairCodes,
  pairTitle,
  planGlossaryBatch,
  READER_STATUSES,
  statusCounts,
  VOCABULARY_STATUSES,
  vocabularyCsv,
  vocabularyFileName,
  type BookFilter,
  type GlossaryCandidate,
  type LanguageGroup,
  type StatusFilter,
} from './reader/vocabulary';

const appRoot = document.querySelector<HTMLDivElement>('#app');
if (!appRoot) throw new Error('Missing #app element.');
const app: HTMLDivElement = appRoot;
const chromeRoot = document.querySelector<HTMLDivElement>('#chrome');
if (!chromeRoot) throw new Error('Missing #chrome element.');
const chrome: HTMLDivElement = chromeRoot;

/**
 * The app is a scroll pane, not the document: the viewport is fixed and
 * `#app` scrolls. That is what makes a modal sheet safe — a top-layer
 * `<dialog>`'s scroll ancestor is the viewport, and the viewport cannot move,
 * so a gesture on the sheet can never reach the story behind it. Every scroll
 * in the app goes through these three helpers; nothing may touch
 * `window.scrollY` or `window.scrollTo` directly.
 *
 * The reading bar is outside the pane, in `#chrome`: a sticky header inside an
 * accelerated scroll container has its top recomputed per frame and could be
 * left unpainted after a page zoom on iPad (0.25.6). Anchors therefore measure
 * from the pane's own top edge.
 */
function scrollTop(): number {
  return app.scrollTop;
}

function scrollTo(top: number): void {
  app.scrollTop = Math.max(0, top);
}

let book: Book | null = null;
let chapter: Chapter | null = null;
let imageUrls: string[] = [];
let renderedBlocks: HTMLElement[] = [];
let settings: ReaderSettings = { ...DEFAULT_SETTINGS };
/** Mirrors settings.diagnostics; the log module owns where entries land. */
let logFull = false;
let settingsSaveTimer: number | undefined;
let settingsSave: Promise<void> = Promise.resolve();
let settingsDirty = false;
let currentPairId: string | null = null;
let positionTimer: number | undefined;
let scrollFrame: number | undefined;
let restoring = false;
let annotations: Annotation[] = [];
let annotationsByPair = new Map<string, Annotation[]>();
let annotationsDirty = false;
let pairsById = new Map<string, Pair>();
let paragraphRanges = new WeakMap<HTMLElement, PairRange[]>();
let tapOrigin: { x: number; y: number; at: number } | null = null;
let learningOpening = false;
let readingSession: {
  bookId: string;
  startedAt: number;
  lastAt: number;
  writtenSeconds: number;
} | null = null;
let readingCheckpoint: number | undefined;

function revokeImageUrls(): void {
  for (const url of imageUrls) URL.revokeObjectURL(url);
  imageUrls = [];
}

function importError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function formatImportDate(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(timestamp);
}

function formatShortDate(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(
    timestamp,
  );
}

const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');

function applySettings(): void {
  const root = document.documentElement;
  const palette = resolveTheme(settings.theme, darkScheme.matches);
  root.dataset.theme = palette;
  root.dataset.display = settings.displayMode;
  root.dataset.languages = settings.languages;
  root.dataset.order = settings.languageOrder;
  root.style.setProperty('--reader-size', `${settings.fontSize}px`);
  root.style.setProperty('--reader-line-height', String(settings.lineHeight));
  root.style.setProperty('--reader-font', fontStack(settings.fontFamily));
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLORS[palette]);
  try {
    localStorage.setItem(THEME_HINT_KEY, palette);
  } catch {
    // Storage blocked: the boot shim falls back to the OS preference.
  }
}

darkScheme.addEventListener('change', () => {
  if (settings.theme === 'system') applySettings();
});

function updateSettings(patch: Partial<ReaderSettings>): void {
  settings = normalizeSettings({ ...settings, ...patch });
  applySettings();
  settingsDirty = true;
  if (settingsSaveTimer !== undefined) window.clearTimeout(settingsSaveTimer);
  settingsSaveTimer = window.setTimeout(() => {
    settingsSaveTimer = undefined;
    void flushSettings();
  }, 200);
}

function flushSettings(): Promise<void> {
  if (settingsSaveTimer !== undefined) {
    window.clearTimeout(settingsSaveTimer);
    settingsSaveTimer = undefined;
  }
  if (!settingsDirty) return settingsSave;

  settingsDirty = false;
  const snapshot = settings;
  settingsSave = settingsSave
    .catch(() => undefined)
    .then(() => saveSettings(snapshot))
    .catch((cause: unknown) => {
      console.warn('Could not save reader settings.', cause);
    });
  return settingsSave;
}

/**
 * A modal sheet owns the gesture, and the safety is structural rather than
 * event-based: the viewport cannot scroll (`html` is fixed) and the story lives
 * in `#app`, a scroll pane that is not an ancestor of the dialog, so a gesture
 * on the sheet has no chain that reaches the story.
 *
 * This listener therefore only keeps the sheet's own behaviour sane. A
 * `touchmove` that starts on a control is never cancelled, so a range slider
 * keeps the gesture and follows the finger from anywhere on its track. A
 * `touchmove` that starts on a box inside the sheet which can scroll — the
 * sheet itself when it overflows, the chapter list — is left alone too, so the
 * sheet still scrolls. Everything else on the sheet's surface is cancelled:
 * a drag there is neither a page pan nor a text selection.
 */
function sheetGestureGuard(): void {
  document.addEventListener(
    'touchmove',
    (event) => {
      if (!document.querySelector('dialog[open]')) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target && sheetOwnsGesture(target)) return;
      event.preventDefault();
    },
    { passive: false },
  );
}

/**
 * Whether the gesture belongs to the sheet: a control that drags itself, or a
 * box inside the sheet that can scroll.
 */
function sheetOwnsGesture(target: Element): boolean {
  for (
    let node: Element | null = target;
    node && node !== document.body;
    node = node.parentElement
  ) {
    if (node.matches('input, select, textarea, button')) return true;
    const style = window.getComputedStyle(node);
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      node.scrollHeight - node.clientHeight > 1
    ) {
      return true;
    }
  }
  return false;
}

interface ChoiceRow<T extends string> {
  /** Group id, also the prefix of the label id. */
  id: string;
  label: string;
  options: readonly { id: T; label: string }[];
  current: T;
  apply: (id: T) => void;
}

/**
 * One choice row as segmented buttons, never a native `<select>`.
 *
 * The sheet used six `<select>`s until 0.12.6. Inside a modal sheet on iOS 26
 * the native picker took about a second to finish presenting (its shadow
 * arrived late), and the first tap on a control sometimes opened the picker and
 * closed it again. Both are the platform picker's, not the page's: a sheet that
 * owns its controls is one plain click, with no presentation to wait for.
 */
function choiceRow<T extends string>(row: ChoiceRow<T>): HTMLElement {
  const element = document.createElement('div');
  element.className = 'setting-choice';
  const name = document.createElement('span');
  name.className = 'setting-name';
  name.id = `${row.id}-label`;
  name.textContent = row.label;

  const group = document.createElement('div');
  group.className = 'segmented';
  group.id = row.id;
  group.setAttribute('role', 'group');
  group.setAttribute('aria-labelledby', name.id);

  for (const option of row.options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'segment';
    button.dataset.value = option.id;
    button.textContent = option.label;
    button.setAttribute('aria-pressed', String(option.id === row.current));
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-pressed') === 'true') return;
      for (const other of Array.from(group.children)) {
        other.setAttribute('aria-pressed', String(other === button));
      }
      row.apply(option.id);
    });
    group.append(button);
  }

  element.append(name, group);
  return element;
}

/**
 * Paint the track up to the thumb. The sheet's sliders are custom-drawn (a
 * 28 px knob, iOS-sized), so `accent-color` no longer supplies the fill.
 */
function rangeFill(input: HTMLInputElement): void {
  const min = Number(input.min);
  const max = Number(input.max);
  const ratio = max > min ? (Number(input.value) - min) / (max - min) : 0;
  input.style.setProperty('--fill', `${Math.min(1, Math.max(0, ratio)) * 100}%`);
}

function openSettings(): void {
  if (document.querySelector('.settings-dialog[open]')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'settings-dialog';
  dialog.setAttribute('aria-labelledby', 'settings-title');

  const heading = document.createElement('h2');
  heading.id = 'settings-title';
  heading.textContent = 'Reading settings';
  // `showModal` would land on the first control — now a segment button — so
  // start on the heading: the thumb is not on a choice it did not make.
  heading.tabIndex = -1;

  const displayRow = choiceRow({
    id: 'settings-display',
    label: 'Display',
    options: DISPLAY_MODES,
    current: settings.displayMode,
    apply: (id) => {
      updateSettings({ displayMode: id });
      rerenderReader();
      void flushSettings();
    },
  });

  const languagesRow = choiceRow({
    id: 'settings-languages',
    label: 'Languages',
    options: LANGUAGE_MODES,
    current: settings.languages,
    apply: (id) => {
      updateSettings({ languages: id });
      rerenderReader();
      void flushSettings();
    },
  });

  const orderRow = choiceRow({
    id: 'settings-order',
    label: 'Order',
    options: LANGUAGE_ORDERS,
    current: settings.languageOrder,
    apply: (id) => {
      updateSettings({ languageOrder: id });
      rerenderReader();
      void flushSettings();
    },
  });

  const ipaPinyinRow = choiceRow({
    id: 'settings-ipa-pinyin',
    label: 'IPA / Pinyin',
    options: IPA_PINYIN_MODES,
    current: settings.ipaPinyin,
    apply: (id) => {
      updateSettings({ ipaPinyin: id });
      rerenderReader();
      void flushSettings();
    },
  });

  /* The font row is a disclosure, not a palette of chips: Apple Books shows
     `Font  Iowan ›` and pushes a list, which keeps the sheet short enough to
     fit a phone. The list is a second panel of this same dialog — plain
     buttons, no native picker — so one tap swaps the body and nothing waits
     on the platform. */
  const fontRow = document.createElement('button');
  fontRow.type = 'button';
  fontRow.className = 'setting-disclosure';
  fontRow.id = 'settings-font';
  const fontRowName = document.createElement('span');
  fontRowName.className = 'setting-disclosure-name';
  fontRowName.textContent = 'Font';
  const fontValue = document.createElement('span');
  fontValue.className = 'setting-disclosure-value';
  fontValue.id = 'settings-font-value';
  fontValue.textContent =
    READER_FONTS.find((font) => font.id === settings.fontFamily)?.label ?? settings.fontFamily;
  const chevron = document.createElement('span');
  chevron.className = 'setting-chevron';
  chevron.textContent = '›';
  chevron.setAttribute('aria-hidden', 'true');
  fontRow.append(fontRowName, fontValue, chevron);

  const mainPanel = document.createElement('section');
  mainPanel.className = 'sheet-panel';
  mainPanel.append(heading, displayRow, languagesRow, orderRow, ipaPinyinRow, fontRow);

  /* Diagnostics is the second disclosure. A reader reporting "it got slow"
     cannot open a console on a phone, so the app records its own evidence and
     hands it over as a text file. Basic keeps failures; detailed adds actions
     and timings. Nothing leaves the device unless Export is tapped. */
  const logRow = document.createElement('button');
  logRow.type = 'button';
  logRow.className = 'setting-disclosure';
  logRow.id = 'settings-log';
  const logRowName = document.createElement('span');
  logRowName.className = 'setting-disclosure-name';
  logRowName.textContent = 'Diagnostics';
  const logValue = document.createElement('span');
  logValue.className = 'setting-disclosure-value';
  logValue.id = 'settings-log-value';
  logValue.textContent = logFull ? 'Detailed' : 'Basic';
  const logChevron = document.createElement('span');
  logChevron.className = 'setting-chevron';
  logChevron.textContent = '›';
  logChevron.setAttribute('aria-hidden', 'true');
  logRow.append(logRowName, logValue, logChevron);
  const logNote = document.createElement('p');
  logNote.className = 'setting-note';
  logNote.textContent = 'Kept on this device. Exported only when you tap it.';
  mainPanel.append(logRow, logNote);

  const fontPanel = document.createElement('section');
  fontPanel.className = 'sheet-panel';
  fontPanel.id = 'settings-font-panel';
  fontPanel.hidden = true;

  const logPanel = document.createElement('section');
  logPanel.className = 'sheet-panel';
  logPanel.id = 'settings-log-panel';
  logPanel.hidden = true;

  const fontBack = document.createElement('button');
  fontBack.type = 'button';
  fontBack.className = 'sheet-back';
  fontBack.textContent = '‹ Reading settings';

  const fontHeading = document.createElement('h2');
  fontHeading.id = 'settings-font-title';
  fontHeading.textContent = 'Font';
  fontHeading.tabIndex = -1;

  const fontList = document.createElement('div');
  fontList.className = 'font-list';
  fontList.id = 'settings-font-list';
  fontList.setAttribute('role', 'group');
  fontList.setAttribute('aria-labelledby', 'settings-font-title');

  for (const font of READER_FONTS) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'font-option';
    option.dataset.value = font.id;
    option.textContent = font.label;
    option.style.fontFamily = font.stack;
    option.setAttribute('aria-pressed', String(font.id === settings.fontFamily));
    option.addEventListener('click', () => {
      if (option.getAttribute('aria-pressed') !== 'true') {
        for (const other of Array.from(fontList.children)) {
          other.setAttribute('aria-pressed', String(other === option));
        }
        updateSettings({ fontFamily: font.id });
        fontValue.textContent = font.label;
      }
      showPanel('main');
    });
    fontList.append(option);
  }

  fontPanel.append(fontBack, fontHeading, fontList);

  const logBack = document.createElement('button');
  logBack.type = 'button';
  logBack.className = 'sheet-back';
  logBack.textContent = '‹ Reading settings';

  const logHeading = document.createElement('h2');
  logHeading.id = 'settings-log-title';
  logHeading.textContent = 'Diagnostics';
  logHeading.tabIndex = -1;

  const logToggle = document.createElement('button');
  logToggle.type = 'button';
  logToggle.className = 'setting-disclosure log-toggle';
  logToggle.id = 'settings-log-toggle';
  const logToggleName = document.createElement('span');
  logToggleName.className = 'setting-disclosure-name';
  logToggleName.textContent = 'Record actions and timings';
  const logToggleValue = document.createElement('span');
  logToggleValue.className = 'setting-disclosure-value';
  logToggleValue.id = 'settings-log-toggle-value';
  logToggleValue.textContent = logFull ? 'On' : 'Off';
  const logToggleChevron = document.createElement('span');
  logToggleChevron.className = 'setting-chevron';
  logToggleChevron.setAttribute('aria-hidden', 'true');
  logToggleChevron.textContent = '›';
  logToggle.append(logToggleName, logToggleValue, logToggleChevron);
  logToggle.setAttribute('aria-pressed', String(logFull));

  const logCount = document.createElement('p');
  logCount.className = 'setting-note';
  logCount.id = 'settings-log-count';
  const logPreview = document.createElement('pre');
  logPreview.className = 'log-preview';
  logPreview.id = 'settings-log-preview';
  logPreview.textContent = 'Nothing recorded yet.';

  const refreshPreview = (): void => {
    const list = logEntries();
    logCount.textContent = `${list.length} ${list.length === 1 ? 'entry' : 'entries'} kept`;
    logPreview.textContent =
      list.length === 0
        ? 'Nothing recorded yet.'
        : list
            .slice(-12)
            .map((entry) => `${entry.level.toUpperCase()} ${entry.area}: ${entry.message}`)
            .join('\n');
  };

  logToggle.addEventListener('click', () => {
    logFull = !logFull;
    setDetailedLog(logFull);
    logToggleValue.textContent = logFull ? 'On' : 'Off';
    logValue.textContent = logFull ? 'Detailed' : 'Basic';
    logToggle.setAttribute('aria-pressed', String(logFull));
    updateSettings({ diagnostics: logFull ? 'detailed' : 'basic' });
    logAction('diagnostics', logFull ? 'Detailed logging on' : 'Detailed logging off');
    void flushSettings();
    refreshPreview();
  });

  const logExport = document.createElement('button');
  logExport.type = 'button';
  logExport.className = 'settings-close log-export';
  logExport.textContent = 'Export diagnostics';
  logExport.addEventListener('click', () => {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadText(
      `linguet-log-${stamp}.txt`,
      formatLog(
        {
          version: BUILD_INFO.version,
          build: BUILD_INFO.build,
          commit: BUILD_INFO.commit,
          dirty: BUILD_INFO.dirty,
          userAgent: navigator.userAgent,
          detailed: logFull,
        },
        logEntries(),
      ),
      'text/plain;charset=utf-8',
    );
    logAction('diagnostics', 'Log exported');
    refreshPreview();
  });

  const logClear = document.createElement('button');
  logClear.type = 'button';
  logClear.className = 'log-clear';
  logClear.textContent = 'Clear log';
  logClear.addEventListener('click', () => {
    clearLog();
    refreshPreview();
  });

  logPanel.append(logBack, logHeading, logToggle, logCount, logPreview, logExport, logClear);

  type Panel = 'main' | 'font' | 'log';
  const showPanel = (panel: Panel): void => {
    mainPanel.hidden = panel !== 'main';
    fontPanel.hidden = panel !== 'font';
    logPanel.hidden = panel !== 'log';
    const title =
      panel === 'font' ? 'settings-font-title' : panel === 'log' ? 'settings-log-title' : 'settings-title';
    dialog.setAttribute('aria-labelledby', title);
    (panel === 'font' ? fontHeading : panel === 'log' ? logHeading : heading).focus();
    if (panel === 'log') refreshPreview();
  };
  fontRow.addEventListener('click', () => showPanel('font'));
  fontBack.addEventListener('click', () => showPanel('main'));
  logRow.addEventListener('click', () => showPanel('log'));
  logBack.addEventListener('click', () => showPanel('main'));

  const sizeRow = document.createElement('label');
  sizeRow.className = 'setting';
  const sizeLabel = document.createElement('span');
  sizeLabel.textContent = 'Text size';
  const sizeValue = document.createElement('output');
  sizeValue.value = `${settings.fontSize} px`;
  const sizeInput = document.createElement('input');
  sizeInput.type = 'range';
  sizeInput.min = String(FONT_SIZE_MIN);
  sizeInput.max = String(FONT_SIZE_MAX);
  sizeInput.step = '1';
  sizeInput.value = String(settings.fontSize);
  rangeFill(sizeInput);
  sizeInput.addEventListener('input', () => {
    const value = Number(sizeInput.value);
    sizeValue.value = `${value} px`;
    rangeFill(sizeInput);
    updateSettings({ fontSize: value });
  });
  sizeRow.append(sizeLabel, sizeValue, sizeInput);
  mainPanel.append(sizeRow);

  const lineRow = document.createElement('label');
  lineRow.className = 'setting';
  const lineLabel = document.createElement('span');
  lineLabel.textContent = 'Line height';
  const lineValue = document.createElement('output');
  lineValue.value = settings.lineHeight.toFixed(1);
  const lineInput = document.createElement('input');
  lineInput.type = 'range';
  lineInput.min = '1.3';
  lineInput.max = '1.9';
  lineInput.step = '0.1';
  lineInput.value = String(settings.lineHeight);
  rangeFill(lineInput);
  lineInput.addEventListener('input', () => {
    const value = Number(lineInput.value);
    lineValue.value = value.toFixed(1);
    rangeFill(lineInput);
    updateSettings({ lineHeight: value });
  });
  lineRow.append(lineLabel, lineValue, lineInput);
  mainPanel.append(lineRow);

  const themeRow = choiceRow({
    id: 'settings-theme',
    label: 'Theme',
    options: THEMES,
    current: settings.theme,
    apply: (id) => {
      updateSettings({ theme: id });
      void flushSettings();
    },
  });
  mainPanel.append(themeRow);

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'settings-close';
  close.textContent = 'Done';

  let closing = false;
  const closeSettings = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    close.disabled = true;
    await flushSettings();
    dialog.close();
  };

  close.addEventListener('click', () => void closeSettings());

  dialog.append(mainPanel, fontPanel, logPanel, close);
  dialog.addEventListener('close', () => {
    dialog.remove();
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    void closeSettings();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) void closeSettings();
  });
  document.body.append(dialog);
  dialog.showModal();
  heading.focus();
}

function openChapters(): void {
  if (!book || document.querySelector('.chapters-dialog[open]')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'settings-dialog chapters-dialog';
  dialog.setAttribute('aria-labelledby', 'chapters-title');

  const heading = document.createElement('h2');
  heading.id = 'chapters-title';
  heading.textContent = 'Chapters';
  heading.tabIndex = -1;

  const list = document.createElement('div');
  list.className = 'chapter-list';
  for (const candidate of book.chapters) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'chapter-item';
    const current = candidate.index === chapter?.index;
    if (current) {
      item.classList.add('current');
      item.setAttribute('aria-current', 'true');
    }
    const name = document.createElement('span');
    name.textContent = candidate.label;
    item.append(name);
    item.addEventListener('click', () => {
      dialog.close();
      const next = book?.chapters.find((entry) => entry.index === candidate.index);
      if (next) void openChapter(next);
    });
    list.append(item);
  }

  dialog.append(heading, list);
  dialog.addEventListener('close', () => {
    dialog.remove();
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dialog.close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
  heading.focus();
  list.querySelector('.current')?.scrollIntoView({ block: 'center' });
}

/**
 * Hand the open chapter to another app as plain text — a TTS reader, Notes,
 * Mail. One language per share, because a voice reads one: the sheet offers the
 * book's source and its translation separately, never both at once, and never
 * the IPA line (a pronunciation key is not prose).
 *
 * The system share sheet is the only path to an arbitrary installed app, and
 * `navigator.share` must be called inside the tap that asked for it — so the
 * tap that picks a language calls it directly instead of building a payload
 * first. Where the API is absent or refuses the text, the same text goes to the
 * clipboard and the sheet says so, rather than failing silently.
 */
function openShare(): void {
  if (!book || !chapter || document.querySelector('.share-dialog[open]')) return;
  const activeBook = book;
  const activeChapter = chapter;

  const dialog = document.createElement('dialog');
  dialog.className = 'settings-dialog share-dialog';
  dialog.setAttribute('aria-labelledby', 'share-title');

  const heading = document.createElement('h2');
  heading.id = 'share-title';
  heading.textContent = 'Share chapter';
  heading.tabIndex = -1;

  const lead = document.createElement('p');
  lead.className = 'share-lead';

  const options = [
    { side: 'source' as const, lang: activeBook.sourceLang },
    { side: 'target' as const, lang: activeBook.targetLang },
  ]
    .filter((entry) => entry.lang && entry.lang !== 'und')
    .map((entry) => ({ ...entry, text: chapterText(activeChapter, entry.side).trim() }))
    .filter((entry) => entry.text.length > 0);

  const status = document.createElement('p');
  status.className = 'share-status';
  status.setAttribute('role', 'status');

  dialog.append(heading);
  if (options.length === 0) {
    lead.textContent = 'This chapter has no text to share.';
    dialog.append(lead);
  } else {
    lead.textContent = `${activeChapter.label} · sent as plain text, to the app you pick`;
    dialog.append(lead);
    for (const option of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'share-option';
      button.dataset.side = option.side;
      button.textContent = `Share ${languageName(option.lang)}`;
      button.addEventListener('click', () => {
        void deliverChapter(
          `${activeBook.title} — ${activeChapter.label}`,
          option.text,
          status,
          dialog,
        );
      });
      dialog.append(button);
    }
  }
  dialog.append(status);

  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'settings-close';
  done.textContent = 'Done';
  done.addEventListener('click', () => dialog.close());
  dialog.append(done);

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dialog.close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  heading.focus();
}

/**
 * Send one payload to the system share sheet, falling back to the clipboard.
 * `navigator.share` resolves when the reader sends the text and rejects with
 * `AbortError` when they dismiss the sheet; a missing or refused share leaves
 * the sheet open with the copied text instead of losing the chapter.
 */
async function deliverChapter(
  title: string,
  text: string,
  status: HTMLElement,
  dialog: HTMLDialogElement,
): Promise<void> {
  const report = (message: string, tone: 'success' | 'error'): void => {
    status.textContent = message;
    status.dataset.tone = tone;
  };
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      dialog.close();
      return;
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      console.warn('Could not open the share sheet; copying instead.', cause);
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    report('Copied — paste it into the app that reads aloud.', 'success');
  } catch (cause) {
    console.warn('Could not copy the chapter.', cause);
    report('This device could not share or copy the chapter.', 'error');
  }
}

function downloadCsv(fileName: string, body: string): void {
  downloadText(fileName, `\uFEFF${body}`, 'text/csv;charset=utf-8');
}

/** Save one text payload to the device; the only way anything leaves the app. */
function downloadText(fileName: string, body: string, type: string): void {
  const blob = new Blob([body], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Safari needs the blob alive while its download starts; a minute is free.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Notes for the export, joined by pair id across the books involved. */
async function vocabularyNotes(entries: VocabularyEntry[]): Promise<Map<string, string>> {
  const notes = new Map<string, string>();
  const bookIds = new Set(entries.map((entry) => entry.bookId));
  for (const bookId of bookIds) {
    let saved: Annotation[];
    try {
      saved = await listBookAnnotations(bookId);
    } catch {
      continue;
    }
    for (const annotation of saved) {
      const text = annotation.note?.trim();
      if (annotation.kind !== 'note' || !text) continue;
      const key = `${annotation.bookId}\u0000${annotation.pairId}`;
      const previous = notes.get(key);
      notes.set(key, previous ? `${previous} / ${text}` : text);
    }
  }
  return notes;
}

function vocabularyRow(entry: VocabularyEntry, onOpen: () => void): HTMLLIElement {
  const item = document.createElement('li');
  item.className = 'words-row';

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'words-open';
  open.addEventListener('click', onOpen);

  const main = document.createElement('div');
  main.className = 'words-row-main';
  const term = document.createElement('p');
  term.className = 'words-term';
  term.textContent = entry.term;
  main.append(term);
  if (entry.entry) {
    const gloss = document.createElement('p');
    gloss.className = 'words-gloss';
    gloss.textContent = entry.entry;
    main.append(gloss);
  }
  const meta = document.createElement('p');
  meta.className = 'words-meta';
  meta.textContent = [
    entry.surface !== entry.term ? entry.surface : '',
    entry.bookTitle,
    entry.chapterLabel,
  ]
    .filter(Boolean)
    .join(' · ');
  main.append(meta);

  const status = VOCABULARY_STATUSES.find((candidate) => candidate.id === entry.status);
  const mark = document.createElement('span');
  mark.className = 'words-mark';
  mark.dataset.status = entry.status;
  mark.textContent = status?.glyph ?? '○';
  mark.setAttribute('role', 'img');
  mark.setAttribute('aria-label', status?.label ?? entry.status);
  mark.title = status?.label ?? entry.status;

  const chevron = document.createElement('span');
  chevron.className = 'words-row-chevron';
  chevron.textContent = '›';
  chevron.setAttribute('aria-hidden', 'true');

  open.append(main, mark, chevron);
  item.append(open);
  return item;
}

/** Marks the captured word inside its stored sentence when the offsets still fit. */
function markStoredWord(line: HTMLElement, entry: VocabularyEntry): void {
  const text = line.textContent ?? '';
  const start = Math.max(0, Math.min(entry.start, text.length));
  const end = Math.max(0, Math.min(entry.end, text.length));
  if (end <= start || text.slice(start, end) !== entry.surface) return;
  markTextRange(line, start, end, 'words-detail-word');
}

/**
 * The Words sheet: pairs first, then one pair's list. The pair is the deck, so
 * a word never appears beside another language; search, status, and export all
 * stay inside the opened pair.
 */
function openWords(): void {
  if (document.querySelector('.words-dialog')) return;

  const dialog = document.createElement('dialog');
  dialog.className = 'settings-dialog words-dialog';
  dialog.setAttribute('aria-labelledby', 'words-title');
  const view = document.createElement('div');
  view.className = 'words-view';
  dialog.append(view);

  dialog.addEventListener('close', () => {
    dialog.remove();
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dialog.close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  let entries: VocabularyEntry[] = [];
  let groups: LanguageGroup[] = [];
  let selected: string | null = null;
  let query = '';
  let status: StatusFilter = 'all';
  let bookFilter: BookFilter = 'all';
  let exporting = false;
  // The filtered rows, and how many of them are in the list right now.
  let visible: VocabularyEntry[] = [];
  let drawn = 0;
  // Bumped by every render, so a late note read cannot paint over a new view.
  let renderToken = 0;
  // The list position survives a word card, so Back returns where it was.
  let listScroll = 0;

  const keyOf = (group: LanguageGroup): string =>
    `${group.sourceLang}\u0000${group.targetLang}`;
  const current = (): LanguageGroup | null =>
    groups.find((group) => keyOf(group) === selected) ?? null;

  const doneButton = (): HTMLButtonElement => {
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'words-done';
    done.textContent = 'Done';
    done.addEventListener('click', () => {
      dialog.close();
    });
    return done;
  };

  const bar = (options: {
    title?: string;
    back?: () => void;
    backLabel?: string;
  }): HTMLElement => {
    const head = document.createElement('div');
    head.className = 'words-head';
    if (options.title) {
      const title = document.createElement('h2');
      title.id = 'words-title';
      title.tabIndex = -1;
      title.textContent = options.title;
      head.append(title);
    } else if (options.back) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'sheet-back';
      const label = options.backLabel ?? 'Words';
      back.textContent = `‹ ${label}`;
      back.title = label;
      back.addEventListener('click', options.back);
      head.append(back);
    }
    head.append(doneButton());
    return head;
  };

  const renderPairs = (loading = false, error?: string): void => {
    renderToken += 1;
    selected = null;
    view.replaceChildren();
    const head = bar({ title: 'Words' });
    const body = document.createElement('div');
    body.className = 'words-body';

    const lead = document.createElement('p');
    lead.className = 'words-lead';
    if (error) {
      lead.textContent = error;
      lead.setAttribute('role', 'alert');
    } else if (loading) {
      lead.textContent = 'Loading saved words…';
    } else {
      lead.textContent = `${groups.length} language ${
        groups.length === 1 ? 'pair' : 'pairs'
      } · ${entries.length} ${entries.length === 1 ? 'word' : 'words'}`;
    }
    body.append(lead);

    if (!loading && !error) {
      if (groups.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'words-empty';
        empty.textContent =
          'No saved words yet. Tap a word while reading and choose Save.';
        body.append(empty);
      } else {
        const list = document.createElement('ul');
        list.className = 'words-pairs';
        for (const group of groups) {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'words-pair';

          const main = document.createElement('span');
          main.className = 'words-pair-main';
          const title = document.createElement('span');
          title.className = 'words-pair-title';
          title.textContent = pairTitle(group.sourceLang, group.targetLang);
          const meta = document.createElement('span');
          meta.className = 'words-pair-meta';
          meta.textContent = [
            pairCodes(group.sourceLang, group.targetLang),
            group.exportedAt ? `exported ${formatShortDate(group.exportedAt)}` : 'not exported',
          ].join(' · ');
          main.append(title, meta);

          const count = document.createElement('span');
          count.className = 'words-count';
          const total = document.createElement('b');
          total.textContent = String(group.entries.length);
          const unit = document.createElement('small');
          unit.textContent = group.entries.length === 1 ? 'word' : 'words';
          count.append(total, unit);

          const chevron = document.createElement('span');
          chevron.className = 'words-pair-chevron';
          chevron.textContent = '›';
          chevron.setAttribute('aria-hidden', 'true');

          card.append(main, count, chevron);
          card.addEventListener('click', () => renderList(group));
          const item = document.createElement('li');
          item.append(card);
          list.append(item);
        }
        body.append(list);
        const note = document.createElement('p');
        note.className = 'words-note';
        note.textContent =
          'Each pair is its own deck in Anki: one CSV, one card template, one voice.';
        body.append(note);
      }
    }

    view.append(head, body);
    head.querySelector('h2')?.focus();
  };

  const renderList = (group: LanguageGroup, reset = true): void => {
    renderToken += 1;
    selected = keyOf(group);
    if (reset) {
      query = '';
      status = 'all';
      bookFilter = 'all';
    }
    view.replaceChildren();

    const head = bar({ back: () => renderPairs() });

    const body = document.createElement('div');
    body.className = 'words-body';
    const title = document.createElement('h2');
    title.id = 'words-title';
    title.tabIndex = -1;
    title.className = 'words-pair-title';
    title.textContent = pairTitle(group.sourceLang, group.targetLang);

    const meta = document.createElement('p');
    meta.className = 'words-lead';

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'words-search';
    search.placeholder = `Search ${group.entries.length} ${
      group.entries.length === 1 ? 'word' : 'words'
    }`;
    search.setAttribute('aria-label', 'Search saved words');
    search.autocomplete = 'off';
    search.autocapitalize = 'off';
    search.spellcheck = false;
    search.enterKeyHint = 'search';
    // Returning from a word keeps the filter it was found under; a fresh list
    // starts empty.
    search.value = query;

    const statusRow = document.createElement('div');
    statusRow.className = 'words-status';
    statusRow.setAttribute('role', 'group');
    statusRow.setAttribute('aria-label', 'Status');
    const filters: { id: StatusFilter; label: string }[] = [
      { id: 'all', label: 'All' },
      ...VOCABULARY_STATUSES.map((candidate) => ({
        id: candidate.id as StatusFilter,
        label: candidate.label,
      })),
    ];
    const chips = new Map<StatusFilter, HTMLButtonElement>();
    for (const filter of filters) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'words-chip';
      chip.dataset.filter = filter.id;
      chip.addEventListener('click', () => {
        status = filter.id;
        updateRows();
      });
      chips.set(filter.id, chip);
      statusRow.append(chip);
    }

    const list = document.createElement('ul');
    list.className = 'words-list';
    const line = document.createElement('p');
    line.className = 'words-status-line';
    line.setAttribute('role', 'status');

    // A deck can hold two editions of one work, and only one is being read:
    // the book chips appear only when there is something to choose between, so
    // a single-book deck keeps the short list it had before.
    const books = deckBooks(group.entries);
    if (
      bookFilter !== 'all' &&
      !books.some((candidate) => candidate.id === bookFilter)
    ) {
      bookFilter = 'all';
    }
    const bookRow = document.createElement('div');
    bookRow.className = 'words-status words-books';
    bookRow.setAttribute('role', 'group');
    bookRow.setAttribute('aria-label', 'Book');
    const bookChips = new Map<string, HTMLButtonElement>();
    if (books.length > 0) {
      const options = [
        { id: 'all', label: 'All books', count: group.entries.length },
        ...books.map((candidate) => ({
          id: candidate.id,
          label: candidate.title,
          count: candidate.count,
        })),
      ];
      for (const option of options) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'words-chip';
        chip.dataset.book = option.id;
        chip.textContent = `${option.label} ${option.count}`;
        chip.title = option.label;
        chip.addEventListener('click', () => {
          bookFilter = option.id;
          updateRows();
        });
        bookChips.set(option.id, chip);
        bookRow.append(chip);
      }
      body.append(title, meta, search, bookRow, statusRow, list, line);
    } else {
      body.append(title, meta, search, statusRow, list, line);
    }

    const foot = document.createElement('div');
    foot.className = 'words-foot';
    const exportButton = document.createElement('button');
    exportButton.type = 'button';
    exportButton.className = 'words-export';
    const footNote = document.createElement('p');
    footNote.className = 'words-foot-note';
    foot.append(exportButton, footNote);

    view.append(head, body, foot);

    let updateRows = (): void => undefined;

    const exportGroup = async (): Promise<void> => {
      const groupNow = current();
      if (!groupNow || exporting) return;
      const rows = filterVocabulary(groupNow.entries, query, status, bookFilter);
      if (rows.length === 0) return;
      exporting = true;
      updateRows();
      line.textContent = '';
      delete line.dataset.tone;
      try {
        const notes = await vocabularyNotes(rows);
        downloadCsv(
          vocabularyFileName(groupNow.sourceLang, groupNow.targetLang, new Date()),
          vocabularyCsv(rows, notes),
        );
        await markVocabularyExported(
          rows.map((row) => row.id),
          Date.now(),
        );
        entries = await listVocabulary();
        groups = groupVocabulary(entries);
        updateRows();
        line.textContent = `Exported ${rows.length} ${
          rows.length === 1 ? 'word' : 'words'
        } ✓`;
        line.dataset.tone = 'success';
      } catch (cause) {
        console.warn('Could not export these words.', cause);
        line.textContent = 'Could not export these words.';
        line.dataset.tone = 'error';
      } finally {
        exporting = false;
        updateRows();
      }
    };

    // A deck of thousands is one tap away (a glossary chapter adds hundreds at
    // once), and every row is a button with three text nodes. Measured in
    // WebKit, building all of them cost 130 ms at 20 words, 320 ms at 800, and
    // 700 ms at 2500 - inside a modal sheet, on a phone, per keystroke of the
    // search field. So rows are drawn in pages: the first page opens the list,
    // and the next page appears when the body nears its end. The count in the
    // footer is still the filtered total, and export is unchanged.
    const PAGE = 60;
    const renderPage = (from: number, to: number): void => {
      const slice = visible.slice(from, to);
      const fragment = document.createDocumentFragment();
      for (const row of slice) {
        fragment.append(
          vocabularyRow(row, () => {
            listScroll = body.scrollTop;
            const now = current();
            if (now) renderDetail(row, now);
          }),
        );
      }
      list.append(fragment);
    };

    updateRows = (): void => {
      const groupNow = current();
      if (!groupNow) return;
      const counts = statusCounts(groupNow.entries, query, bookFilter);
      for (const [id, chip] of chips) {
        const label =
          id === 'all' ? 'All' : (VOCABULARY_STATUSES.find((item) => item.id === id)?.label ?? id);
        chip.textContent = `${label} ${counts[id]}`;
        chip.setAttribute('aria-pressed', String(id === status));
      }
      for (const [id, chip] of bookChips) {
        chip.setAttribute('aria-pressed', String(id === bookFilter));
      }
      visible = filterVocabulary(groupNow.entries, query, status, bookFilter);
      drawn = 0;
      list.replaceChildren();
      if (visible.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'words-empty';
        empty.textContent = query.trim()
          ? 'No saved words match this search.'
          : 'No words saved in this pair yet.';
        list.append(empty);
      } else if (visible.length <= PAGE) {
        drawn = visible.length;
        renderPage(0, visible.length);
      } else {
        drawn = PAGE;
        renderPage(0, PAGE);
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'words-more';
        const label = (): string =>
          `Show ${Math.min(PAGE, visible.length - drawn)} more · ${
            visible.length - drawn
          } left`;
        more.textContent = label();
        const reveal = (): void => {
          if (drawn >= visible.length) return;
          const from = drawn;
          drawn = Math.min(visible.length, drawn + PAGE);
          renderPage(from, drawn);
          more.hidden = drawn >= visible.length;
          more.textContent = more.hidden ? '' : label();
        };
        more.addEventListener('click', reveal);
        list.append(more);
      }
      if (visible.length > PAGE) {
        logAction(
          'words',
          'List page drawn',
          `${Math.min(PAGE, visible.length)} of ${visible.length} rows`,
        );
      }
      exportButton.disabled = visible.length === 0 || exporting;
      exportButton.textContent = `Export ${visible.length} ${
        visible.length === 1 ? 'word' : 'words'
      } as CSV`;
      footNote.textContent = `Anki preset · ${pairCodes(
        groupNow.sourceLang,
        groupNow.targetLang,
      )} · UTF-8`;
      const chosenBook = books.find((candidate) => candidate.id === bookFilter);
      meta.textContent = [
        pairCodes(groupNow.sourceLang, groupNow.targetLang),
        `${groupNow.entries.length} ${groupNow.entries.length === 1 ? 'word' : 'words'}`,
        chosenBook ? chosenBook.title : '',
        groupNow.exportedAt
          ? `exported ${formatShortDate(groupNow.exportedAt)}`
          : 'not exported',
      ]
        .filter(Boolean)
        .join(' · ');
    };

    search.addEventListener('input', () => {
      query = search.value;
      updateRows();
    });
    exportButton.addEventListener('click', () => {
      void exportGroup();
    });

    updateRows();
    title.focus();
    if (!reset) body.scrollTop = listScroll;
  };

  /**
   * Sends the reader to the sentence a word came from. Vocabulary outlives its
   * book, so a deleted book explains itself instead of jumping; the pair id
   * beats the stored chapter index when a re-import moved chapters.
   */
  const goToWord = async (
    entry: VocabularyEntry,
    button: HTMLButtonElement,
    footNote: HTMLElement,
  ): Promise<void> => {
    const token = renderToken;
    button.disabled = true;
    let target: Book | null = null;
    try {
      target = await loadBook(entry.bookId);
    } catch (cause) {
      console.warn('Could not open this word’s book.', cause);
    }
    // Back or Done while the book was loading means no jump.
    if (!dialog.open || token !== renderToken) return;
    if (!target) {
      footNote.textContent = 'This word’s book is no longer in the library.';
      footNote.dataset.tone = 'error';
      button.disabled = false;
      return;
    }
    const owner = chapterForPair(target, entry.pairId);
    const chapterMatch =
      owner ?? target.chapters.find((candidate) => candidate.label === entry.chapterLabel);
    if (!chapterMatch) {
      footNote.textContent = 'Could not find this word in the book.';
      footNote.dataset.tone = 'error';
      button.disabled = false;
      return;
    }
    dialog.close();
    await openBook(target.id, {
      chapterIndex: chapterMatch.index,
      pairId: owner ? entry.pairId : null,
    });
  };

  /**
   * One saved word: the sentence pair with the word marked, the note kept for
   * that pair, and the way back to where it was captured.
   */
  const renderDetail = (entry: VocabularyEntry, group: LanguageGroup): void => {
    renderToken += 1;
    const token = renderToken;
    view.replaceChildren();
    const head = bar({
      back: () => renderList(group, false),
      backLabel: pairTitle(group.sourceLang, group.targetLang),
    });

    const body = document.createElement('div');
    body.className = 'words-body words-detail';

    const title = document.createElement('h2');
    title.id = 'words-title';
    title.tabIndex = -1;
    title.textContent = entry.term;

    const meta = document.createElement('p');
    meta.className = 'words-lead';
    meta.textContent = [entry.bookTitle, entry.chapterLabel].filter(Boolean).join(' · ');

    const context = document.createElement('div');
    context.className = 'words-context';

    const sourceLabel = document.createElement('p');
    sourceLabel.className = 'words-detail-label';
    sourceLabel.textContent = `Source · ${languageName(entry.sourceLang)}`;
    const sourceLine = document.createElement('p');
    sourceLine.className = 'words-detail-line';
    sourceLine.textContent = entry.context;
    if (entry.side === 'source') markStoredWord(sourceLine, entry);

    const translationLabel = document.createElement('p');
    translationLabel.className = 'words-detail-label';
    translationLabel.textContent = `Translation · ${languageName(entry.targetLang)}`;
    const translationLine = document.createElement('p');
    translationLine.className = 'words-detail-line';
    translationLine.textContent = entry.translation;
    if (entry.side === 'target') markStoredWord(translationLine, entry);

    context.append(sourceLabel, sourceLine, translationLabel, translationLine);
    body.append(title, meta, context);

    if (entry.entry) {
      const glossLabel = document.createElement('p');
      glossLabel.className = 'words-detail-label';
      glossLabel.textContent = 'Annotation';
      const glossLine = document.createElement('p');
      glossLine.className = 'words-detail-line';
      glossLine.textContent = entry.entry;
      body.append(glossLabel, glossLine);
    }

    const noteBox = document.createElement('div');
    noteBox.className = 'words-detail-notes';
    body.append(noteBox);

    // The card's own fields are the reader's: a base form, a part of speech,
    // and the annotation. Editing them is one disclosure that opens in place, so a
    // reader who only wants to mark a status never scrolls past three inputs.
    const editToggle = document.createElement('button');
    editToggle.type = 'button';
    editToggle.className = 'words-edit-toggle';
    editToggle.setAttribute('aria-expanded', 'false');
    const editLabel = document.createElement('span');
    editLabel.textContent = 'Edit base form and annotation';
    const editChevron = document.createElement('span');
    editChevron.className = 'words-edit-chevron';
    editChevron.textContent = '›';
    editChevron.setAttribute('aria-hidden', 'true');
    editToggle.append(editLabel, editChevron);

    const editPanel = document.createElement('div');
    editPanel.className = 'words-edit-panel';
    editPanel.hidden = true;

    const baseField = document.createElement('label');
    baseField.className = 'words-edit-field';
    const baseCaption = document.createElement('span');
    baseCaption.textContent = 'Base form';
    const baseInput = document.createElement('input');
    baseInput.type = 'text';
    baseInput.maxLength = 80;
    baseInput.value = entry.lemma ?? entry.surface;
    baseInput.autocomplete = 'off';
    baseInput.autocapitalize = 'off';
    baseInput.spellcheck = false;
    baseField.append(baseCaption, baseInput);

    const posField = document.createElement('label');
    posField.className = 'words-edit-field';
    const posCaption = document.createElement('span');
    posCaption.textContent = 'Part of speech';
    const posInput = document.createElement('input');
    posInput.type = 'text';
    posInput.maxLength = 12;
    posInput.value = entry.pos ?? '';
    posInput.placeholder = 'noun, verb…';
    posInput.autocomplete = 'off';
    posInput.autocapitalize = 'off';
    posInput.spellcheck = false;
    posField.append(posCaption, posInput);

    const glossField = document.createElement('label');
    glossField.className = 'words-edit-field';
    const glossCaption = document.createElement('span');
    glossCaption.textContent = 'Annotation';
    const glossInput = document.createElement('input');
    glossInput.type = 'text';
    glossInput.maxLength = 120;
    glossInput.value = entry.entry;
    glossInput.autocomplete = 'off';
    glossInput.autocapitalize = 'off';
    glossInput.spellcheck = false;
    glossField.append(glossCaption, glossInput);

    const editActions = document.createElement('div');
    editActions.className = 'words-edit-actions';
    const editSave = document.createElement('button');
    editSave.type = 'button';
    editSave.className = 'words-edit-save';
    editSave.textContent = 'Save changes';
    const editCancel = document.createElement('button');
    editCancel.type = 'button';
    editCancel.className = 'words-edit-cancel';
    editCancel.textContent = 'Cancel';
    editActions.append(editSave, editCancel);

    const editLine = document.createElement('p');
    editLine.className = 'words-edit-line';
    editLine.setAttribute('role', 'status');
    editLine.setAttribute('aria-live', 'polite');

    editPanel.append(baseField, posField, glossField, editActions, editLine);
    body.append(editToggle, editPanel);

    editToggle.addEventListener('click', () => {
      const open = editPanel.hidden;
      editPanel.hidden = !open;
      editToggle.setAttribute('aria-expanded', String(open));
      editChevron.textContent = open ? '⌄' : '›';
      if (open) baseInput.focus();
    });
    editCancel.addEventListener('click', () => {
      baseInput.value = entry.lemma ?? entry.surface;
      posInput.value = entry.pos ?? '';
      glossInput.value = entry.entry;
      editLine.textContent = '';
      delete editLine.dataset.tone;
      editPanel.hidden = true;
      editToggle.setAttribute('aria-expanded', 'false');
      editChevron.textContent = '›';
      editToggle.focus();
    });

    editSave.addEventListener('click', () => {
      const typedBase = baseInput.value.trim().slice(0, 80);
      const typedPos = posInput.value.trim().slice(0, 12).toLowerCase();
      const typedGloss = glossInput.value.trim().slice(0, 120);
      // The base form is the headword: an empty field means the surface itself.
      const next: VocabularyEntry = {
        ...entry,
        term: typedBase || entry.surface,
        pos: typedPos || undefined,
        entry: typedGloss,
        glossSource: typedGloss === entry.entry ? entry.glossSource : 'user',
      };
      if (typedBase && typedBase !== entry.surface) {
        next.lemma = typedBase;
        next.lemmaSource = 'user';
      } else {
        delete next.lemma;
        delete next.lemmaSource;
      }
      if (next.term === entry.term && next.pos === entry.pos && next.entry === entry.entry) {
        editLine.textContent = 'No change to save.';
        delete editLine.dataset.tone;
        return;
      }
      const duplicate = findDuplicateVocabulary(entries, next);
      if (duplicate) {
        editLine.textContent = `“${duplicate.term}” is already a card in this deck.`;
        editLine.dataset.tone = 'error';
        return;
      }
      editSave.disabled = true;
      void (async () => {
        try {
          await saveVocabularyEntry(next);
          Object.assign(entry, next);
          entries = entries.map((row) => (row.id === entry.id ? { ...next } : row));
          groups = groupVocabulary(entries);
          renderDetail(
            entry,
            groups.find((candidate) => keyOf(candidate) === keyOf(group)) ?? group,
          );
        } catch (cause) {
          console.warn('Could not save this word’s edits.', cause);
          editLine.textContent = 'Could not save these changes.';
          editLine.dataset.tone = 'error';
          editSave.disabled = false;
        }
      })();
    });

    // The reader's own judgement: `New` → `Learning` → `Known`. `Exported` is
    // not offered — the CSV writes it — and a status change keeps the card's
    // export date, so the deck still knows it went out.
    const statusLabel = document.createElement('p');
    statusLabel.className = 'words-detail-label';
    statusLabel.textContent = 'Status';
    const statusRow = document.createElement('div');
    statusRow.className = 'words-detail-status';
    statusRow.setAttribute('role', 'group');
    statusRow.setAttribute('aria-label', 'Status');
    const statusLine = document.createElement('p');
    statusLine.className = 'words-status-line';
    statusLine.setAttribute('role', 'status');
    statusLine.setAttribute('aria-live', 'polite');
    let currentStatus = entry.status;

    const paintStatus = (): void => {
      for (const button of statusRow.querySelectorAll('button')) {
        button.setAttribute(
          'aria-pressed',
          String(button.dataset.status === currentStatus),
        );
      }
    };

    const setStatus = async (next: VocabularyStatus): Promise<void> => {
      const previous = currentStatus;
      if (next === previous) return;
      currentStatus = next;
      entry.status = next;
      paintStatus();
      statusLine.textContent = '';
      delete statusLine.dataset.tone;
      try {
        await saveVocabularyStatus(entry.id, next);
        // The card's own copy keeps Back honest: the list re-reads nothing.
        entries = entries.map((row) => (row.id === entry.id ? { ...row, status: next } : row));
        groups = groupVocabulary(entries);
        statusLine.textContent = `Marked ${next} ✓`;
        statusLine.dataset.tone = 'success';
      } catch (cause) {
        console.warn('Could not save this word’s status.', cause);
        currentStatus = previous;
        entry.status = previous;
        paintStatus();
        statusLine.textContent = 'Could not save the status.';
        statusLine.dataset.tone = 'error';
      }
    };

    for (const candidate of READER_STATUSES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'words-chip';
      button.dataset.status = candidate.id;
      button.textContent = candidate.label;
      button.addEventListener('click', () => void setStatus(candidate.id));
      statusRow.append(button);
    }
    paintStatus();
    body.append(statusLabel, statusRow, statusLine);

    const foot = document.createElement('div');
    foot.className = 'words-foot';
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'words-jump';
    jump.textContent = 'Go to word';
    const footNote = document.createElement('p');
    footNote.className = 'words-foot-note';

    jump.addEventListener('click', () => void goToWord(entry, jump, footNote));
    foot.append(jump, footNote);

    view.append(head, body, foot);
    title.focus();

    // The sentence note lives in annotations, not on the vocabulary record, so
    // it is read for this one pair after the card is already usable.
    void (async () => {
      let saved: Annotation[];
      try {
        saved = await listPairAnnotations(entry.bookId, entry.pairId);
      } catch (cause) {
        console.warn('Could not read this sentence’s note.', cause);
        return;
      }
      if (!dialog.open || token !== renderToken) return;
      const notes = saved
        .filter((annotation) => annotation.kind === 'note')
        .map((annotation) => annotation.note?.trim() ?? '')
        .filter(Boolean);
      if (notes.length === 0) return;
      const label = document.createElement('p');
      label.className = 'words-detail-label';
      label.textContent = 'Note';
      const text = document.createElement('p');
      text.className = 'words-detail-note';
      text.textContent = notes.join(' / ');
      noteBox.append(label, text);
    })();
  };

  document.body.append(dialog);
  dialog.showModal();
  renderPairs(true);
  // The two numbers that explain "opening Words takes a second": how long the
  // store read took, and how big the deck was when it did.
  const openedAt = performance.now();
  void (async () => {
    try {
      entries = await listVocabulary();
      groups = groupVocabulary(entries);
      renderPairs();
      logAction(
        'words',
        'Words opened',
        `${entries.length} words · ${Math.round(performance.now() - openedAt)} ms`,
      );
    } catch (cause) {
      console.warn('Could not load saved words.', cause);
      renderPairs(false, 'Could not load saved words.');
    }
  })();
}

async function renderLibrary(error?: string): Promise<void> {
  clearPositionTimer();
  // Reaching the library is a control action, so the span is exact.
  await endReadingSession('interactive');
  revokeImageUrls();
  book = null;
  chapter = null;
  renderedBlocks = [];
  currentPairId = null;
  restoring = false;
  annotations = [];
  annotationsByPair = new Map();
  annotationsDirty = false;
  pairsById = new Map();
  paragraphRanges = new WeakMap();
  tapOrigin = null;

  const screen = document.createElement('main');
  screen.className = 'library-screen';

  const header = document.createElement('header');
  header.className = 'library-header';
  const title = document.createElement('h1');
  title.textContent = 'Linguet';
  const subtitle = document.createElement('p');
  subtitle.className = 'lede';
  subtitle.textContent = 'Your offline bilingual library.';
  const buildTag = document.createElement('p');
  buildTag.className = 'build-tag';
  buildTag.textContent = formatBuildTag(BUILD_INFO);
  buildTag.dataset.version = BUILD_INFO.version;
  buildTag.dataset.build = String(BUILD_INFO.build);
  buildTag.dataset.commit = BUILD_INFO.commit;
  buildTag.dataset.dirty = String(BUILD_INFO.dirty);
  buildTag.title = [
    `Linguet ${BUILD_INFO.version}`,
    `build ${BUILD_INFO.build}${BUILD_INFO.dirty ? ' (uncommitted changes)' : ''}`,
    `commit ${BUILD_INFO.commit}`,
  ].join(' · ');
  header.append(title, subtitle, buildTag);
  screen.append(header);

  const addRow = document.createElement('div');
  addRow.className = 'library-actions';
  const add = document.createElement('label');
  add.className = 'file-button';
  add.textContent = 'Add BePub ZIP';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.zip,application/zip,application/epub+zip';
  input.className = 'file-input';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void importFile(file);
    input.value = '';
  });
  add.append(input);
  addRow.append(add);
  const words = document.createElement('button');
  words.type = 'button';
  words.className = 'words-button';
  words.textContent = 'Words';
  words.addEventListener('click', openWords);
  addRow.append(words);
  screen.append(addRow);

  let loadError = error;
  let books: LibraryBook[] = [];
  let positions = new Map<string, ReadingPosition>();
  let reading = new Map<string, ReadingTime>();
  let todaySeconds = 0;
  let persistent = true;
  try {
    const [shelf, savedPositions, savedReading, today] = await Promise.all([
      listBooks(),
      listPositions(),
      listReadingTimes(),
      getReadingDay(localDateKey(Date.now())),
    ]);
    books = shelf;
    positions = new Map(savedPositions.map((position) => [position.bookId, position]));
    reading = new Map(savedReading.map((entry) => [entry.bookId, entry]));
    todaySeconds = today?.seconds ?? 0;
    persistent = await ensurePersistent();
  } catch (cause) {
    loadError = importError(cause, 'The library could not be opened.');
  }

  if (books.length > 0 || todaySeconds > 0) {
    const todayLine = document.createElement('p');
    todayLine.className = 'library-today';
    todayLine.textContent = `Today · ${formatReadingTime(todaySeconds)}`;
    screen.append(todayLine);
  }

  if (loadError) {
    const message = document.createElement('p');
    message.className = 'error';
    message.setAttribute('role', 'alert');
    message.textContent = loadError;
    screen.append(message);
  }

  if (books.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = loadError
      ? 'No books are available until storage opens.'
      : 'No books yet. Add a BePub ZIP to start reading.';
    screen.append(empty);
  } else {
    const list = document.createElement('ul');
    list.className = 'book-list';

    for (const item of books) {
      const card = document.createElement('li');
      card.className = 'book-card';

      const info = document.createElement('div');
      info.className = 'book-info';
      const bookTitle = document.createElement('h2');
      bookTitle.textContent = item.title;
      const author = document.createElement('p');
      author.className = 'book-author';
      author.textContent = item.author;
      const meta = document.createElement('p');
      meta.className = 'book-meta';
      meta.textContent = [
        `${item.sourceLang} → ${item.targetLang}`,
        `${item.stats.pairs.toLocaleString()} pairs`,
        `${item.stats.documents} chapters`,
        `${item.stats.images} images`,
      ].join(' · ');
      const saved = positions.get(item.id);
      const percent = saved ? Math.round(saved.progress * 100) : 0;
      const progress = document.createElement('div');
      progress.className = 'book-progress';
      const progressLabel = document.createElement('span');
      progressLabel.className = 'book-progress-label';
      progressLabel.textContent = saved ? `${percent}% read` : 'Not started';
      const progressTrack = document.createElement('span');
      progressTrack.className = 'book-progress-track';
      progressTrack.setAttribute('role', 'progressbar');
      progressTrack.setAttribute('aria-label', 'Reading progress');
      progressTrack.setAttribute('aria-valuemin', '0');
      progressTrack.setAttribute('aria-valuemax', '100');
      progressTrack.setAttribute('aria-valuenow', String(percent));
      progressTrack.setAttribute('aria-valuetext', progressLabel.textContent);
      const progressFill = document.createElement('span');
      progressFill.className = 'book-progress-fill';
      progressFill.style.width = `${percent}%`;
      progressTrack.append(progressFill);
      progress.append(progressLabel, progressTrack);
      const imported = document.createElement('p');
      imported.className = 'book-note';
      const savedReading = reading.get(item.id);
      imported.textContent = `${
        savedReading ? `Read ${formatReadingTime(savedReading.seconds)} · ` : ''
      }Imported ${formatImportDate(item.importedAt)}`;
      info.append(bookTitle, author, meta, progress, imported);

      const actions = document.createElement('div');
      actions.className = 'book-actions';
      const read = document.createElement('button');
      read.type = 'button';
      read.className = 'read-button';
      read.textContent = 'Read';
      read.addEventListener('click', () => void openBook(item.id));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'delete-button';
      remove.textContent = 'Delete';
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Delete “${item.title}” from this device?`)) return;
        try {
          await deleteBook(item.id);
          await renderLibrary();
        } catch (cause) {
          await renderLibrary(importError(cause, 'Could not delete this book.'));
        }
      });
      actions.append(read, remove);

      card.append(info, actions);
      list.append(card);
    }

    screen.append(list);
  }

  if (!persistent && books.length > 0) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent =
      'This browser may clear stored books when space runs low. Keep your BePub ZIPs so you can import them again.';
    screen.append(note);
  }

  chrome.replaceChildren();
  app.replaceChildren(screen);
  // Back to the app's own language: the shelf is chrome, not book text.
  document.documentElement.lang = 'en';
}

function renderImporting(fileName: string): void {
  clearPositionTimer();
  revokeImageUrls();
  book = null;
  chapter = null;
  renderedBlocks = [];
  currentPairId = null;
  restoring = false;
  annotations = [];
  annotationsByPair = new Map();
  annotationsDirty = false;
  pairsById = new Map();
  paragraphRanges = new WeakMap();
  tapOrigin = null;

  const screen = document.createElement('main');
  screen.className = 'import-screen';
  screen.setAttribute('aria-busy', 'true');

  const title = document.createElement('h1');
  title.textContent = 'Linguet';
  const status = document.createElement('p');
  status.className = 'lede';
  status.textContent = `Importing ${fileName}…`;
  const note = document.createElement('p');
  note.className = 'note';
  note.textContent = 'Normalizing chapters and storing the book on this device.';

  screen.append(title, status, note);
  chrome.replaceChildren();
  app.replaceChildren(screen);
}

async function importFile(file: File): Promise<void> {
  renderImporting(file.name);
  try {
    const parsed = parseBePubZip(await file.arrayBuffer(), file.name);
    if (parsed.chapters.length === 0) {
      throw new ImportError('This book has no readable chapters.');
    }
    await ensurePersistent();
    await saveBook(parsed);
    await openBook(parsed.id);
  } catch (error) {
    await renderLibrary(importError(error, 'Could not import this file.'));
  }
}

/**
 * Opens a book at its stored position, or at `jump` when the Words sheet sends
 * the reader to the sentence a word came from. A pair id picks the chapter, so
 * a stale stored index cannot block the jump.
 */
async function openBook(
  id: string,
  jump?: { chapterIndex: number; pairId: string | null },
): Promise<void> {
  clearPositionTimer();
  // Opening another book is a control action: exact span, no grace minute.
  void endReadingSession('interactive');
  const openStartedAt = performance.now();
  try {
    const [loaded, saved] = await Promise.all([
      loadBook(id),
      getPosition(id).catch(() => null),
    ]);
    if (!loaded) throw new Error('This book is no longer in the library.');
    if (loaded.chapters.length === 0) throw new Error('This book has no readable chapters.');

    book = loaded;
    const targetPair = jump ? jump.pairId : (saved?.pairId ?? null);
    // The stored chapter index can shift when a re-import merges a continuation
    // split; the pair id survives that, so it picks the chapter first.
    const pairOwner = targetPair ? chapterForPair(loaded, targetPair) : undefined;
    const savedChapter =
      pairOwner ??
      (jump
        ? loaded.chapters.find((candidate) => candidate.index === jump.chapterIndex)
        : saved
          ? loaded.chapters.find((candidate) => candidate.index === saved.chapterIndex)
          : undefined);
    chapter = savedChapter ?? loaded.chapters[0];
    // Only the rendered chapter's marks are needed, so a book with thousands
    // of notes elsewhere pays nothing for them on open.
    annotations = await listChapterAnnotations(id, chapter.index);
    annotationsDirty = false;
    indexAnnotations();
    const restorePair = savedChapter && targetPair ? targetPair : null;
    currentPairId = restorePair ?? firstPairId(chapter);
    restoring = Boolean(restorePair);

    const loadMs = Math.round(performance.now() - openStartedAt);
    renderReader({ eagerImages: Boolean(restorePair) });
    logAction(
      'reader',
      'Chapter opened',
      `${loaded.chapters.length} chapters · chapter ${chapter.index + 1} · ${loadMs} ms to first paint`,
    );
    // Count from the first painted chapter, not from the end of image decoding:
    // a reader who leaves during restore still spent that moment reading.
    beginReadingSession(loaded.id);

    let fallback = false;
    if (restorePair) {
      await nextPaint();
      await decodeImages();
      if (book !== loaded || chapter !== savedChapter) return;
      const found = scrollToPair(restorePair);
      if (!found) {
        scrollTo(0);
        currentPairId = firstPairId(chapter);
        fallback = true;
      }
    } else {
      scrollTo(0);
      void persistPosition();
    }

    await nextPaint();
    if (book !== loaded) return;
    restoring = false;
    if (jump || fallback) void persistPosition();
  } catch (error) {
    await renderLibrary(importError(error, 'Could not open this book.'));
  }
}

async function openChapter(next: Chapter): Promise<void> {
  if (!book || !chapter) return;
  const activeBook = book;
  const previous = chapter;
  clearPositionTimer();
  let stored: Annotation[];
  try {
    stored = await listChapterAnnotations(activeBook.id, next.index);
  } catch (cause) {
    console.warn('Could not load this chapter’s notes.', cause);
    stored = [];
  }
  if (book !== activeBook || chapter !== previous) return;
  chapter = next;
  annotations = stored;
  annotationsDirty = false;
  indexAnnotations();
  currentPairId = firstPairId(next);
  restoring = false;
  renderReader();
  scrollTo(0);
  void persistPosition();
}

function rerenderReader(): void {
  if (!book || !chapter) return;
  const activeBook = book;
  const activeChapter = chapter;
  const anchor = currentPairId ?? topPairId();
  restoring = true;
  renderReader({ eagerImages: true });
  if (!anchor) {
    restoring = false;
    return;
  }
  void (async () => {
    await nextPaint();
    await decodeImages();
    if (book === activeBook && chapter === activeChapter) scrollToPair(anchor);
    restoring = false;
  })();
}

function clearPositionTimer(): void {
  if (positionTimer !== undefined) {
    window.clearTimeout(positionTimer);
    positionTimer = undefined;
  }
}

function touchReadingSession(): void {
  if (!readingSession) return;
  // Every interaction is a reading record, including a control tap: the time
  // span to the last of them is the session's measured reading time.
  readingSession.lastAt = Math.max(readingSession.lastAt, Date.now());
}

function stopReadingCheckpoint(): void {
  if (readingCheckpoint !== undefined) {
    window.clearInterval(readingCheckpoint);
    readingCheckpoint = undefined;
  }
}

/**
 * Starts counting when a book is actually on screen. Opening another book, or
 * returning from the library, ends the previous session first.
 */
function beginReadingSession(bookId: string): void {
  if (readingSession?.bookId === bookId) {
    touchReadingSession();
    return;
  }
  // A stale session here means the hidden event was missed; credit it without
  // pretending an interaction caused the boundary.
  void endReadingSession('idle');
  const now = Date.now();
  readingSession = { bookId, startedAt: now, lastAt: now, writtenSeconds: 0 };
  stopReadingCheckpoint();
  // A checkpoint keeps a long read from being lost to a crash; it writes only
  // elapsed whole seconds, never the grace minute.
  readingCheckpoint = window.setInterval(
    () => void commitReadingSession('checkpoint'),
    60_000,
  );
}

/**
 * Writes the session's credit. A checkpoint records elapsed seconds; a final
 * commit replaces that partial credit with the rounded span and clears the
 * session. `interactive` means a tap or key ended it (the span is exact);
 * `idle` means the app went away (the reader gets the grace minute). `at`
 * decides the local day the delta lands on.
 */
async function commitReadingSession(
  reason: 'checkpoint' | 'interactive' | 'idle',
): Promise<void> {
  const session = readingSession;
  if (!session) return;
  const final = reason !== 'checkpoint';
  const span = Math.max(0, session.lastAt - session.startedAt);
  const targetSeconds = final
    ? sessionReadingMinutes(session.startedAt, session.lastAt, reason === 'interactive') * 60
    : Math.floor(span / 1000);
  const delta = targetSeconds - session.writtenSeconds;
  if (final) {
    readingSession = null;
    stopReadingCheckpoint();
  }
  if (delta <= 0) return;
  session.writtenSeconds = targetSeconds;
  const at = session.lastAt + (reason === 'idle' ? READING_GRACE_MS : 0);
  try {
    await addReadingTime(session.bookId, delta, at);
  } catch (cause) {
    console.warn('Could not save reading time.', cause);
  }
}

function endReadingSession(reason: 'interactive' | 'idle'): Promise<void> {
  return commitReadingSession(reason);
}

async function nextPaint(): Promise<void> {
  await new Promise<number>(requestAnimationFrame);
  await new Promise<number>(requestAnimationFrame);
}

async function decodeImages(): Promise<void> {
  await Promise.all(
    Array.from(document.images).map((image) => image.decode().catch(() => undefined)),
  );
}

function pairElement(pairId: string): HTMLElement | null {
  const exact = renderedBlocks.find((block) => block.dataset.pairId === pairId);
  if (exact) return exact;
  // Paragraph mode renders one element per block; fall back to the block id.
  const bid = pairId.split(':')[0];
  if (!bid) return null;
  return renderedBlocks.find((block) => block.dataset.bid === bid) ?? null;
}

function scrollToPair(pairId: string): boolean {
  const element = pairElement(pairId);
  if (!element) return false;
  // The bar lives outside the pane, so the visible story area starts at the
  // pane's own top edge. `scrollTop() + rect.top` is content-relative, so the
  // bar's height must come back out of it.
  const offset = app.getBoundingClientRect().top + 8;
  const top = scrollTop() + element.getBoundingClientRect().top - offset;
  scrollTo(top);
  currentPairId = pairId;
  return true;
}

function topPairId(): string | null {
  const threshold = app.getBoundingClientRect().top + 4;
  let last: string | null = null;
  for (const pair of renderedBlocks) {
    last = pair.dataset.pairId ?? null;
    if (pair.getBoundingClientRect().bottom > threshold) return last;
  }
  return last;
}

function handleScroll(): void {
  if (!book || !chapter || restoring || scrollFrame !== undefined) return;
  touchReadingSession();
  scrollFrame = window.requestAnimationFrame(() => {
    scrollFrame = undefined;
    if (!book || !chapter || restoring) return;
    const pairId = topPairId();
    if (pairId !== currentPairId) schedulePositionSave(pairId);
  });
}

function schedulePositionSave(pairId: string | null): void {
  currentPairId = pairId;
  if (restoring) return;
  clearPositionTimer();
  positionTimer = window.setTimeout(() => {
    positionTimer = undefined;
    void persistPosition();
  }, 400);
}

async function persistPosition(): Promise<void> {
  const activeBook = book;
  const activeChapter = chapter;
  if (!activeBook || !activeChapter || restoring) return;

  const position: ReadingPosition = {
    bookId: activeBook.id,
    chapterIndex: activeChapter.index,
    pairId: currentPairId,
    progress: progressAt(activeBook, activeChapter.index, currentPairId),
    updatedAt: Date.now(),
  };

  try {
    await savePosition(position);
  } catch (cause) {
    console.warn('Could not save the reading position.', cause);
  }
}

async function flushPosition(): Promise<void> {
  clearPositionTimer();
  await persistPosition();
}

async function leaveReader(): Promise<void> {
  await flushPosition();
  await renderLibrary();
}

const RUN_ELEMENTS: Record<InlineStyle, 'em' | 'strong'> = { em: 'em', strong: 'strong' };

/** Builds text nodes only: the parser's whitelist is the only source of elements. */
function appendRuns(
  parent: HTMLElement,
  runs: InlineRun[] | undefined,
  fallback: string,
): void {
  if (!runs || runs.length === 0) {
    if (fallback) parent.append(document.createTextNode(fallback));
    return;
  }
  for (const run of runs) {
    if (run.break) {
      parent.append(document.createElement('br'));
      continue;
    }
    if (!run.style) {
      parent.append(document.createTextNode(run.text));
      continue;
    }
    const element = document.createElement(RUN_ELEMENTS[run.style]);
    element.textContent = run.text;
    parent.append(element);
  }
}

function languageParagraph(lang: string, className: 'src' | 'tgt'): HTMLParagraphElement {
  const element = document.createElement('p');
  element.className = className;
  element.lang = lang;
  return element;
}

/**
 * IPA or pinyin rides inside the source paragraph, so language order, the
 * language mode, and the paragraph grid all treat it as part of the source
 * line. Pinyin is a Chinese romanization (`zh-Latn`); IPA carries the
 * registered `fonipa` variant of the source language (`fr-fonipa`).
 */
function appendIpaPinyin(
  source: HTMLElement,
  value: string | undefined,
  sourceLang: string,
): void {
  if (settings.ipaPinyin !== 'sentence' || !value) return;
  const element = document.createElement('span');
  element.className = 'ipa-pinyin';
  element.lang = ipaPinyinLang(sourceLang);
  element.textContent = value;
  source.prepend(element);
}

/** Applies the language mode and order, then appends whichever languages exist. */
function appendLanguages(
  container: HTMLElement,
  source: HTMLElement,
  target: HTMLElement | null,
): void {
  const sourceVisible = settings.languages !== 'target';
  const targetVisible = settings.languages !== 'source' && target !== null;
  if (settings.languageOrder === 'target-first') {
    if (target && targetVisible) container.append(target);
    if (sourceVisible) container.append(source);
  } else {
    if (sourceVisible) container.append(source);
    if (target && targetVisible) container.append(target);
  }
}

/** Groups the open book's annotations by pair; rebuilt on every write. */
function indexAnnotations(): void {
  annotationsByPair = new Map();
  for (const annotation of annotations) {
    const list = annotationsByPair.get(annotation.pairId);
    if (list) list.push(annotation);
    else annotationsByPair.set(annotation.pairId, [annotation]);
  }
}

/**
 * One class per annotation. `text` is the drift check for a ranged mark: a
 * stored slice that no longer matches the edition is skipped, never painted on
 * other words. Sentence marks cover both lines; a word marks only its side.
 */
function markClass(annotation: Annotation): string | null {
  if (annotation.kind === 'word') return 'reader-mark reader-word';
  if (annotation.kind === 'sentence' || annotation.kind === 'passage') {
    return 'reader-mark reader-highlight';
  }
  if (annotation.kind === 'note' && annotation.note?.trim()) {
    return 'reader-mark reader-note';
  }
  return null;
}

/**
 * Paints a pair's annotations inside one rendered line. `lineStart` is the
 * pair's DOM offset when the line is a joined paragraph; it is 0 in sentence
 * mode. Full-line marks are painted for both languages, word marks only on the
 * side that was captured.
 */
function paintLineMarks(
  line: HTMLElement,
  pair: Pair,
  side: 'source' | 'target',
  lineStart = 0,
): void {
  const list = annotationsByPair.get(pair.id);
  if (!list) return;
  const text = side === 'source' ? pair.source : pair.target;
  if (!text) return;
  const map = pairTextMap(
    text,
    side === 'source' ? pair.sourceRuns : pair.targetRuns,
  );
  const fullEnd = lineStart + map.toDom(text.length);

  for (const annotation of list) {
    if (annotation.kind === 'word') continue;
    const className = markClass(annotation);
    if (!className) continue;
    if (
      annotation.side === side &&
      text.slice(annotation.start, annotation.end) !== annotation.text
    ) {
      continue;
    }
    markTextRange(line, lineStart, fullEnd, className);
  }

  for (const annotation of list) {
    if (annotation.kind !== 'word' || annotation.side !== side) continue;
    if (text.slice(annotation.start, annotation.end) !== annotation.text) continue;
    const className = markClass(annotation);
    if (!className) continue;
    const marks = markTextRange(
      line,
      lineStart + map.toDom(annotation.start),
      lineStart + map.toDom(annotation.end),
      className,
    );
    for (const mark of marks) mark.dataset.annotationId = annotation.id;
  }
}

/** Sentence mode: the pair is the line, so the whole text of both sides is marked. */
function paintPairMarks(element: HTMLElement, pair: Pair): void {
  const source = element.querySelector<HTMLElement>(':scope > .src');
  const target = element.querySelector<HTMLElement>(':scope > .tgt');
  if (source) paintLineMarks(source, pair, 'source');
  if (target) paintLineMarks(target, pair, 'target');
}

/** A text-only block is its own "pair"; the whole block is the annotated unit. */
function paintTextMarks(paragraph: HTMLElement, pair: Pair): void {
  paintLineMarks(paragraph, pair, 'source');
}

/** Paragraph mode: the pair is a slice of the joined line, at its stored range. */
function paintParagraphMarks(
  element: HTMLElement,
  ranges: PairRange[],
): void {
  const source = element.querySelector<HTMLElement>(':scope > .src');
  const target = element.querySelector<HTMLElement>(':scope > .tgt');
  for (const range of ranges) {
    const pair = pairsById.get(range.pairId);
    if (!pair) continue;
    if (source) paintLineMarks(source, pair, 'source', range.source.start);
    if (target && range.target) {
      paintLineMarks(target, pair, 'target', range.target.start);
    }
  }
}

/**
 * A caret at the tap point, as a DOM-text offset inside one line. WebKit calls
 * the first API, Gecko the second; both ignore the IPA/pinyin line, which is
 * not part of any pair's sentence.
 */
function caretOffset(line: HTMLElement, x: number, y: number): number | null {
  const fallback = document as Document & {
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offsetNode: Node; offset: number } | null;
  };
  let node: Node | null = null;
  let offset = 0;
  const range = document.caretRangeFromPoint(x, y);
  if (range) {
    node = range.startContainer;
    offset = range.startOffset;
  } else {
    const position = fallback.caretPositionFromPoint?.(x, y);
    if (position) {
      node = position.offsetNode;
      offset = position.offset;
    }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const text = node as Text;
  if (!line.contains(text) || text.parentElement?.closest('.ipa-pinyin')) return null;

  let total = 0;
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const candidate = current as Text;
    if (candidate.parentElement?.closest('.ipa-pinyin')) continue;
    if (candidate === text) return total + offset;
    total += candidate.data.length;
  }
  return null;
}

interface WordTarget {
  side: 'source' | 'target';
  start: number;
  end: number;
  text: string;
}

interface TapTarget {
  pair: Pair;
  side: 'source' | 'target';
  passage: boolean;
  word: WordTarget | null;
}

function pairAt(line: HTMLElement): Pair | null {
  const pairElement = line.closest<HTMLElement>('.pair');
  if (pairElement?.dataset.pairId) {
    return pairsById.get(pairElement.dataset.pairId) ?? null;
  }
  const textBlock = line.closest<HTMLElement>('.text-only[data-pair-id]');
  if (textBlock?.dataset.pairId) {
    return pairsById.get(textBlock.dataset.pairId) ?? null;
  }
  return null;
}

/** Which pair sits under the tap, with the caret's pair offset and its word. */
function tapTargetAt(line: HTMLElement, x: number, y: number): TapTarget | null {
  if (!book) return null;
  const offset = caretOffset(line, x, y);
  if (offset === null) return null;

  const textBlock = line.closest<HTMLElement>('.text-only[data-pair-id]');
  if (textBlock?.dataset.pairId) {
    const pair = pairsById.get(textBlock.dataset.pairId);
    if (!pair) return null;
    const pairOffset = pairTextMap(pair.source, pair.sourceRuns).toPair(offset);
    const word = wordAt(pair.source, pairOffset, book.sourceLang);
    return {
      pair,
      side: 'source',
      passage: true,
      word: word ? { side: 'source', ...word } : null,
    };
  }

  const pairElement = line.closest<HTMLElement>('.pair');
  if (pairElement?.dataset.pairId) {
    const pair = pairsById.get(pairElement.dataset.pairId);
    if (!pair) return null;
    const side: 'source' | 'target' = line.classList.contains('src') ? 'source' : 'target';
    const text = side === 'source' ? pair.source : pair.target;
    const runs = side === 'source' ? pair.sourceRuns : pair.targetRuns;
    const pairOffset = pairTextMap(text, runs).toPair(offset);
    const language = side === 'source' ? book.sourceLang : book.targetLang;
    const word = wordAt(text, pairOffset, language);
    return {
      pair,
      side,
      passage: false,
      word: word ? { side, ...word } : null,
    };
  }

  const paragraph = line.closest<HTMLElement>('.paragraph');
  const ranges = paragraph ? paragraphRanges.get(paragraph) : undefined;
  if (!ranges) return null;
  const side: 'source' | 'target' = line.classList.contains('src') ? 'source' : 'target';
  const language = side === 'source' ? book.sourceLang : book.targetLang;
  for (const range of ranges) {
    const slice = side === 'source' ? range.source : range.target;
    if (!slice || offset < slice.start || offset > slice.end) continue;
    const pair = pairsById.get(range.pairId);
    if (!pair) return null;
    const text = side === 'source' ? pair.source : pair.target;
    const runs = side === 'source' ? pair.sourceRuns : pair.targetRuns;
    const localOffset = offset - slice.start;
    const pairOffset = pairTextMap(text, runs).toPair(localOffset);
    const word = wordAt(text, pairOffset, language);
    return {
      pair,
      side,
      passage: false,
      word: word ? { side, ...word } : null,
    };
  }
  return null;
}

/**
 * A tap is ours; a long-press or drag belongs to the platform. Selection is
 * the giveaway: while the system menu has a range, the app stays out of it.
 */
function handleReaderTap(event: MouseEvent, reader: HTMLElement): void {
  const selection = document.getSelection();
  if (selection && !selection.isCollapsed) return;
  if (event.detail === 0) return;
  const origin = tapOrigin;
  tapOrigin = null;
  if (
    origin &&
    (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 12 ||
      performance.now() - origin.at > 800)
  ) {
    return;
  }
  if (!book || !chapter) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target || target.closest('.ipa-pinyin')) return;
  const line = target.closest<HTMLElement>('.src, .tgt, .text-only');
  if (!line || !reader.contains(line)) return;
  const passage = line.classList.contains('text-only');

  const wordMark = target.closest<HTMLElement>('mark[data-annotation-id]');
  if (wordMark?.dataset.annotationId) {
    const annotation = annotations.find(
      (candidate) => candidate.id === wordMark.dataset.annotationId,
    );
    const pair = annotation ? pairsById.get(annotation.pairId) : undefined;
    if (annotation?.kind === 'word' && pair) {
      void openLearning(pair, {
        passage,
        exact: true,
        word: {
          side: annotation.side,
          start: annotation.start,
          end: annotation.end,
          text: annotation.text,
        },
      });
      return;
    }
  }

  const hit = tapTargetAt(line, event.clientX, event.clientY);
  if (hit) {
    void openLearning(hit.pair, {
      passage: hit.passage,
      ...(hit.word ? { word: hit.word } : {}),
    });
    return;
  }
  const pair = pairAt(line);
  if (pair) void openLearning(pair, { passage });
}

/**
 * The learning sheet. A word tap opens it on the Word segment: the word as the
 * title, a one-line context, an editable base form, the edition gloss, a word
 * highlight, and Save. The second segment keeps L0's sentence/passage
 * highlight, both languages, and the pair note, so a tap never loses the older
 * action and neither job scrolls past the other. A caret that yields no word
 * (punctuation, or no Intl.Segmenter) has only the sentence, so that sheet
 * gets no segments.
 *
 * The note is committed when the sheet closes (Done, Escape, backdrop), so one
 * write carries what the reader typed; Remove note deletes immediately and is
 * only reachable on the sentence segment. Marks repaint after close, never
 * under a thumb. Vocabulary is user state and is never written by an import.
 */
async function openLearning(
  pair: Pair,
  options: { passage?: boolean; word?: WordTarget; exact?: boolean } = {},
): Promise<void> {
  if (!book || !chapter) return;
  if (learningOpening || document.querySelector('.learning-dialog[open]')) return;
  const activeBook = book;
  const activeChapter = chapter;
  const passage = Boolean(options.passage);
  const tappedWord = options.word ? { ...options.word } : null;
  let word = tappedWord;
  const existing = annotationsByPair.get(pair.id) ?? [];
  const textOf = (annotation: Annotation): string =>
    annotation.side === 'source' ? pair.source : pair.target;
  const highlightKind: AnnotationKind = passage ? 'passage' : 'sentence';
  let highlight =
    existing.find(
      (annotation) => annotation.kind === highlightKind && annotation.text === textOf(annotation),
    ) ?? null;
  let note =
    existing.find(
      (annotation) => annotation.kind === 'note' && annotation.text === textOf(annotation),
    ) ?? null;
  const wordLang = word?.side === 'target' ? activeBook.targetLang : activeBook.sourceLang;
  const lineText = word ? (word.side === 'target' ? pair.target : pair.source) : '';
  const lineHas = (range: { start: number; end: number }): boolean =>
    range.start >= 0 &&
    range.end <= lineText.length &&
    range.start < range.end;
  let saved: VocabularyEntry | undefined;

  learningOpening = true;
  if (word) {
    // A tap lands on one engine segment. Vietnamese lexical words often span
    // several (`thích nghi`), so a saved range or an edition gloss that covers
    // the tap selects the whole word first; the sheet's phrase chips then let
    // the reader choose a neighbour. A word mark is an exact range and never
    // gets re-snapped.
    if (!options.exact) {
      try {
        const savedAt = await findVocabularyEntryAt(
          activeBook.id,
          pair.id,
          word.side,
          word.start,
          word.end,
        );
        if (savedAt && lineHas(savedAt)) {
          const side = word.side;
          word = {
            side,
            start: savedAt.start,
            end: savedAt.end,
            text: lineText.slice(savedAt.start, savedAt.end),
          };
          saved = savedAt;
        } else {
          const span = glossSpanAt(
            activeBook.glossary,
            pair.id,
            word.side,
            word.start,
            word.end,
          );
          if (
            span &&
            lineHas(span) &&
            countWords(lineText.slice(span.start, span.end), wordLang) <= 6
          ) {
            const side = word.side;
            word = {
              side,
              start: span.start,
              end: span.end,
              text: lineText.slice(span.start, span.end),
            };
          }
        }
      } catch (cause) {
        console.warn('Could not read the saved range.', cause);
      }
    }
    if (options.exact) {
      try {
        saved = await findVocabularyEntry(
          activeBook.id,
          pair.id,
          word.side,
          word.start,
          word.end,
        );
      } catch (cause) {
        console.warn('Could not read the saved word.', cause);
      }
    }
  }
  if (
    book !== activeBook ||
    chapter !== activeChapter ||
    document.querySelector('.learning-dialog[open]')
  ) {
    learningOpening = false;
    return;
  }
  learningOpening = false;

  let wordHighlight = word
    ? existing.find(
        (annotation) =>
          annotation.kind === 'word' &&
          annotation.side === word!.side &&
          annotation.start === word!.start &&
          annotation.end === word!.end &&
          annotation.text === word!.text,
      ) ?? null
    : null;
  let gloss = word
    ? glossAt(activeBook.glossary, pair.id, word.side, word.start, word.end, word.text)
    : undefined;

  const dialog = document.createElement('dialog');
  dialog.className = 'settings-dialog learning-dialog';
  dialog.setAttribute('aria-labelledby', 'learning-title');

  // A word tap titles the sheet with the word itself and splits its two jobs
  // into segments, Apple's segmented control: the word on the left, the
  // sentence it sits in on the right. A tap that resolves no word has only the
  // sentence, so it gets no segments and no word panel.
  const heading = document.createElement('h2');
  heading.id = 'learning-title';
  heading.tabIndex = -1;

  const sentenceLabel = passage ? 'Passage' : 'Sentence';
  if (word) {
    heading.classList.add('learning-title-word');
    heading.lang = wordLang;
    heading.textContent = word.text;
  } else {
    heading.textContent = sentenceLabel;
  }

  let activeTab: 'word' | 'sentence' = word ? 'word' : 'sentence';
  let wordTab: HTMLButtonElement | null = null;
  let sentenceTab: HTMLButtonElement | null = null;

  const tabs = document.createElement('div');
  tabs.className = 'learning-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Word and sentence');

  const makeTab = (id: string, label: string, controls: string): HTMLButtonElement => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'learning-tab';
    tab.id = id;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', controls);
    tab.textContent = label;
    tabs.append(tab);
    return tab;
  };

  const wordPanel = document.createElement('div');
  wordPanel.className = 'learning-panel';
  wordPanel.id = 'learning-panel-word';
  wordPanel.setAttribute('role', 'tabpanel');
  wordPanel.setAttribute('aria-labelledby', 'learning-tab-word');

  const sentencePanel = document.createElement('div');
  sentencePanel.className = 'learning-panel';
  sentencePanel.id = 'learning-panel-sentence';
  sentencePanel.setAttribute('role', 'tabpanel');
  sentencePanel.setAttribute('aria-labelledby', 'learning-tab-sentence');

  const quote = document.createElement('p');
  quote.className = 'learning-quote';
  quote.lang = activeBook.sourceLang;
  quote.textContent = pair.source;

  let baseInput: HTMLInputElement | null = null;
  let wordHighlightButton: HTMLButtonElement | null = null;
  let saveButton: HTMLButtonElement | null = null;
  let context: HTMLParagraphElement | null = null;
  let phraseRow: HTMLDivElement | null = null;
  let glossLine: HTMLParagraphElement | null = null;
  if (word) {
    wordTab = makeTab('learning-tab-word', 'Word', wordPanel.id);
    sentenceTab = makeTab('learning-tab-sentence', sentenceLabel, sentencePanel.id);

    // The line the word sits in: the sentence tab carries both languages, this
    // one only the context the base form is judged against.
    context = document.createElement('p');
    context.className = 'learning-context';
    context.lang = wordLang;
    context.textContent = word.side === 'target' ? pair.target : pair.source;
    wordPanel.append(context);

    phraseRow = document.createElement('div');
    phraseRow.className = 'learning-phrase';
    phraseRow.setAttribute('role', 'group');
    phraseRow.setAttribute('aria-label', 'Phrase');
    wordPanel.append(phraseRow);

    const baseLabel = document.createElement('label');
    baseLabel.className = 'learning-base';
    const baseCaption = document.createElement('span');
    baseCaption.textContent = 'Base form';
    baseInput = document.createElement('input');
    baseInput.type = 'text';
    baseInput.maxLength = 80;
    // Start from the word itself (or its saved lemma): a base form is usually
    // a few characters shorter, so trimming beats retyping. Saving the surface
    // unchanged stores no lemma — the preface is an edit affordance, not a
    // claim about the headword.
    baseInput.value = saved?.lemma ?? word.text;
    baseInput.autocomplete = 'off';
    baseInput.autocapitalize = 'off';
    baseInput.spellcheck = false;
    baseLabel.append(baseCaption, baseInput);
    wordPanel.append(baseLabel);

    glossLine = document.createElement('p');
    glossLine.className = 'learning-gloss';
    glossLine.hidden = true;
    wordPanel.append(glossLine);

    const wordActions = document.createElement('div');
    wordActions.className = 'learning-actions';
    wordHighlightButton = document.createElement('button');
    wordHighlightButton.type = 'button';
    wordHighlightButton.className = 'learning-action';
    wordHighlightButton.textContent = 'Highlight word';
    wordHighlightButton.setAttribute(
      'aria-pressed',
      String(Boolean(wordHighlight)),
    );
    saveButton = document.createElement('button');
    saveButton.type = 'button';
    saveButton.className = 'learning-action learning-save';
    saveButton.textContent = 'Save';
    wordActions.append(wordHighlightButton, saveButton);
    wordPanel.append(wordActions);
  }

  sentencePanel.append(quote);
  if (pair.target) {
    const translation = document.createElement('p');
    translation.className = 'learning-quote learning-translation';
    translation.lang = activeBook.targetLang;
    translation.textContent = pair.target;
    sentencePanel.append(translation);
  }

  const actions = document.createElement('div');
  actions.className = 'learning-actions';
  const highlightButton = document.createElement('button');
  highlightButton.type = 'button';
  highlightButton.className = 'learning-action';
  highlightButton.textContent = `Highlight ${passage ? 'passage' : 'sentence'}`;
  highlightButton.setAttribute('aria-pressed', String(Boolean(highlight)));
  actions.append(highlightButton);
  sentencePanel.append(actions);

  const noteLabel = document.createElement('label');
  noteLabel.className = 'learning-note';
  noteLabel.textContent = 'Note';
  const textarea = document.createElement('textarea');
  textarea.rows = 4;
  textarea.maxLength = 500;
  textarea.placeholder = 'Add a note…';
  textarea.value = note?.note ?? '';
  noteLabel.append(textarea);
  sentencePanel.append(noteLabel);

  const status = document.createElement('p');
  status.className = 'learning-status';
  status.setAttribute('role', 'status');

  const showStatus = (text: string, tone: 'success' | 'error' | '' = ''): void => {
    status.textContent = text;
    if (tone) status.dataset.tone = tone;
    else delete status.dataset.tone;
  };
  if (saved) showStatus('Saved ✓', 'success');
  let baseDirty = false;
  baseInput?.addEventListener('input', () => {
    baseDirty = true;
    if (status.dataset.tone === 'success') showStatus('');
  });

  const footer = document.createElement('div');
  footer.className = 'learning-footer';
  const removeNote = document.createElement('button');
  removeNote.type = 'button';
  removeNote.className = 'learning-remove';
  removeNote.textContent = 'Remove note';
  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'settings-close learning-done';
  done.textContent = 'Done';
  footer.append(removeNote, done);

  let storedNote = note?.note?.trim() ?? '';
  let busy = false;
  let closing = false;
  let spanVersion = 0;
  let spanLookup: Promise<void> | null = null;

  const findWordMark = (target: WordTarget): Annotation | null =>
    annotations.find(
      (annotation) =>
        annotation.kind === 'word' &&
        annotation.side === target.side &&
        annotation.start === target.start &&
        annotation.end === target.end &&
        annotation.text === target.text,
    ) ?? null;

  const paintHeading = (): void => {
    if (!word) return;
    heading.textContent = word.text;
    heading.lang = wordLang;
  };

  const paintContext = (): void => {
    if (!context || !word) return;
    context.textContent = lineText;
    markTextRange(context, word.start, word.end, 'learning-phrase-mark');
  };

  const paintGloss = (): void => {
    if (!glossLine) return;
    const current = word;
    gloss = current
      ? glossAt(activeBook.glossary, pair.id, current.side, current.start, current.end, current.text)
      : undefined;
    glossLine.replaceChildren();
    if (!current || !gloss) {
      glossLine.hidden = true;
      return;
    }
    glossLine.hidden = false;
    glossLine.lang =
      current.side === 'target' ? activeBook.targetLang : activeBook.sourceLang;
    const glossLabel = document.createElement('span');
    glossLabel.className = 'learning-gloss-label';
    glossLabel.textContent = 'Book gloss';
    const glossValue = document.createElement('span');
    const parts: string[] = [];
    if (gloss.ipaPinyin) parts.push(gloss.ipaPinyin);
    if (gloss.lemma && gloss.lemma !== current.text) parts.push(gloss.lemma);
    parts.push(gloss.gloss);
    glossValue.textContent = parts.join(' · ');
    glossLine.append(glossLabel, glossValue);
  };

  const applySaved = (entry: VocabularyEntry | undefined, target: WordTarget): void => {
    saved = entry;
    if (!baseInput) return;
    if (!baseDirty) baseInput.value = entry?.lemma ?? target.text;
    if (entry) showStatus('Saved ✓', 'success');
    else if (status.dataset.tone === 'success') showStatus('');
  };

  const changeWord = (next: WordTarget): void => {
    if (!word || busy) return;
    const current = word;
    if (
      current.side === next.side &&
      current.start === next.start &&
      current.end === next.end
    ) {
      return;
    }
    word = { ...next };
    spanVersion += 1;
    const version = spanVersion;
    saved = undefined;
    baseDirty = false;
    if (baseInput) baseInput.value = next.text;
    showStatus('');
    wordHighlight = findWordMark(next);
    if (wordHighlightButton) {
      wordHighlightButton.setAttribute('aria-pressed', String(Boolean(wordHighlight)));
    }
    paintHeading();
    paintContext();
    paintGloss();
    updatePhraseRow();
    const lookup = findVocabularyEntry(activeBook.id, pair.id, next.side, next.start, next.end)
      .then((entry) => {
        if (version !== spanVersion) return;
        if (
          !word ||
          word.side !== next.side ||
          word.start !== next.start ||
          word.end !== next.end
        ) {
          return;
        }
        applySaved(entry, next);
      })
      .catch((cause) => {
        console.warn('Could not read the saved word.', cause);
        if (version === spanVersion) showStatus('Could not read the saved word.', 'error');
      });
    spanLookup = lookup;
    void lookup.finally(() => {
      if (spanLookup === lookup) spanLookup = null;
    });
  };

  const updatePhraseRow = (): void => {
    if (!phraseRow || !word) return;
    const current = word;
    const vietnamese = wordLang.toLowerCase().split('-')[0] === 'vi';
    const snapped = Boolean(
      tappedWord &&
        (current.start !== tappedWord.start || current.end !== tappedWord.end),
    );
    // `Intl.Segmenter` returns lexical words in German and English; a chip row
    // there would only add height. Vietnamese syllables need it, and a snapped
    // saved/gloss range needs Reset even in another language.
    if (!vietnamese && !snapped) {
      phraseRow.replaceChildren();
      phraseRow.hidden = true;
      return;
    }
    phraseRow.replaceChildren();
    const { before, after } = adjacentWords(lineText, current.start, current.end, wordLang);
    const chips: HTMLButtonElement[] = [];
    const addChip = (text: string, label: string, run: () => void, extra = ''): void => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `learning-phrase-chip${extra ? ` ${extra}` : ''}`;
      chip.textContent = text;
      chip.setAttribute('aria-label', label);
      chip.addEventListener('click', (event) => {
        if (busy) return;
        run();
        // The row is rebuilt; a keyboard user would otherwise lose focus.
        if (event.detail === 0) heading.focus();
      });
      chips.push(chip);
    };
    if (before) {
      addChip(`‹ ${before.text}`, `Include “${before.text}” before this phrase`, () => {
        const next = extendWordRange(lineText, current, 'before', wordLang);
        if (next) changeWord({ side: current.side, ...next });
      });
    }
    if (after) {
      addChip(`${after.text} ›`, `Include “${after.text}” after this phrase`, () => {
        const next = extendWordRange(lineText, current, 'after', wordLang);
        if (next) changeWord({ side: current.side, ...next });
      });
    }
    if (tappedWord && (current.start !== tappedWord.start || current.end !== tappedWord.end)) {
      addChip('Reset', 'Reset to the tapped word', () => {
        changeWord({ ...tappedWord });
      }, 'learning-phrase-reset');
    }
    if (chips.length === 0) {
      phraseRow.hidden = true;
      return;
    }
    const label = document.createElement('span');
    label.className = 'learning-phrase-label';
    label.textContent = 'Phrase';
    phraseRow.hidden = false;
    phraseRow.append(label, ...chips);
  };

  const refreshNoteControls = (): void => {
    removeNote.hidden = activeTab !== 'sentence' || !note;
  };

  const selectTab = (next: 'word' | 'sentence', moveFocus = true): void => {
    activeTab = next;
    wordPanel.hidden = next !== 'word';
    sentencePanel.hidden = next !== 'sentence';
    if (wordTab) {
      wordTab.setAttribute('aria-selected', String(next === 'word'));
      wordTab.tabIndex = next === 'word' ? 0 : -1;
    }
    if (sentenceTab) {
      sentenceTab.setAttribute('aria-selected', String(next === 'sentence'));
      sentenceTab.tabIndex = next === 'sentence' ? 0 : -1;
    }
    refreshNoteControls();
    if (moveFocus) (next === 'word' ? wordTab : sentenceTab)?.focus();
  };

  dialog.append(heading);
  if (word) dialog.append(tabs, wordPanel, sentencePanel);
  else dialog.append(sentencePanel);
  dialog.append(status, footer);
  selectTab(activeTab, false);
  if (word) {
    paintContext();
    paintGloss();
    updatePhraseRow();
  }

  const newId = (prefix: string): string =>
    globalThis.crypto?.randomUUID?.() ??
    `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

  const newAnnotation = (kind: AnnotationKind, range?: WordTarget): Annotation => {
    const side = range?.side ?? (pair.source ? 'source' : 'target');
    const text = range?.text ?? (side === 'source' ? pair.source : pair.target);
    const now = Date.now();
    return {
      id: newId('annotation'),
      bookId: activeBook.id,
      chapterIndex: activeChapter.index,
      pairId: pair.id,
      side,
      start: range?.start ?? 0,
      end: range?.end ?? text.length,
      text,
      kind,
      color: 'yellow',
      createdAt: now,
      updatedAt: now,
    };
  };

  const toggleHighlight = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    highlightButton.disabled = true;
    showStatus('');
    try {
      if (highlight) {
        const id = highlight.id;
        await deleteAnnotation(id);
        annotations = annotations.filter((entry) => entry.id !== id);
        highlight = null;
      } else {
        const annotation = newAnnotation(highlightKind);
        await saveAnnotation(annotation);
        annotations = [...annotations, annotation];
        highlight = annotation;
      }
      indexAnnotations();
      annotationsDirty = true;
      highlightButton.setAttribute('aria-pressed', String(Boolean(highlight)));
    } catch (cause) {
      console.warn('Could not save the highlight.', cause);
      showStatus('Could not save the highlight.', 'error');
    } finally {
      busy = false;
      highlightButton.disabled = false;
    }
  };

  const toggleWordHighlight = async (): Promise<void> => {
    const target = word;
    const button = wordHighlightButton;
    if (!target || !button || busy) return;
    busy = true;
    button.disabled = true;
    showStatus('');
    try {
      if (wordHighlight) {
        const id = wordHighlight.id;
        await deleteAnnotation(id);
        annotations = annotations.filter((entry) => entry.id !== id);
        wordHighlight = null;
      } else {
        const annotation = newAnnotation('word', target);
        await saveAnnotation(annotation);
        annotations = [...annotations, annotation];
        wordHighlight = annotation;
      }
      indexAnnotations();
      annotationsDirty = true;
      button.setAttribute('aria-pressed', String(Boolean(wordHighlight)));
    } catch (cause) {
      console.warn('Could not save the word highlight.', cause);
      showStatus('Could not save the word highlight.', 'error');
    } finally {
      busy = false;
      button.disabled = false;
    }
  };

  const saveWord = async (): Promise<void> => {
    const button = saveButton;
    if (!button || busy) return;
    busy = true;
    button.disabled = true;
    showStatus('');
    try {
      if (spanLookup) await spanLookup;
      const target = word;
      const input = baseInput;
      if (!target || !input) return;
      const typed = input.value.trim().slice(0, 80);
      // The field is prefilled with the surface, so "unchanged" means the reader
      // did not choose a base form: store the surface as the term and no lemma.
      const base = typed === target.text ? '' : typed;
      const existingEntry = saved;
      const record: VocabularyEntry = existingEntry
        ? { ...existingEntry }
        : {
            id: newId('word'),
            bookId: activeBook.id,
            bookTitle: activeBook.title,
            sourceLang: activeBook.sourceLang,
            targetLang: activeBook.targetLang,
            chapterLabel: activeChapter.label,
            pairId: pair.id,
            side: target.side,
            start: target.start,
            end: target.end,
            term: target.text,
            surface: target.text,
            context: pair.source,
            translation: pair.target,
            entry: '',
            status: 'new',
            tags: [],
            createdAt: Date.now(),
          };

      record.bookTitle = activeBook.title;
      record.sourceLang = activeBook.sourceLang;
      record.targetLang = activeBook.targetLang;
      record.chapterLabel = activeChapter.label;
      record.pairId = pair.id;
      record.side = target.side;
      record.start = target.start;
      record.end = target.end;
      record.surface = target.text;
      record.context = pair.source;
      record.translation = pair.target;
      record.term = base || target.text;
      if (base) {
        record.lemma = base;
        record.lemmaSource = 'user';
      } else {
        delete record.lemma;
        delete record.lemmaSource;
      }
      if (gloss) {
        if (!record.entry) record.entry = gloss.gloss;
        if (!record.glossSource) record.glossSource = 'book';
        if (!record.glossId) record.glossId = gloss.id;
      }

      // One card per headword per deck: a second occurrence of the same base
      // form moves the card's sentence to this one instead of adding a row.
      // Read by the deck index, so this costs one query, not the whole store.
      let toWrite = record;
      if (!existingEntry) {
        const deck = await listVocabularyForPair(
          record.sourceLang,
          record.targetLang,
        );
        const duplicate = findDuplicateVocabulary(deck, record);
        if (duplicate) toWrite = mergeVocabularyEntry(duplicate, record);
      }

      await saveVocabularyEntry(toWrite);
      saved = toWrite;
      showStatus('Saved ✓', 'success');
    } catch (cause) {
      console.warn('Could not save the word.', cause);
      showStatus('Could not save the word.', 'error');
    } finally {
      busy = false;
      button.disabled = false;
    }
  };

  let noteSaving: Promise<boolean> | null = null;
  const queueNote = (task: () => Promise<boolean>): Promise<boolean> => {
    const run = (noteSaving ?? Promise.resolve(true)).then(task, task);
    noteSaving = run;
    run.then(
      () => {
        if (noteSaving === run) noteSaving = null;
      },
      () => {
        if (noteSaving === run) noteSaving = null;
      },
    );
    return run;
  };

  const saveNoteValue = (): Promise<boolean> =>
    queueNote(async () => {
      const value = textarea.value.trim().slice(0, 500);
      if (value === storedNote) return true;
      showStatus('');
      try {
        if (value.length === 0) {
          if (note) {
            const id = note.id;
            await deleteAnnotation(id);
            annotations = annotations.filter((entry) => entry.id !== id);
            note = null;
          }
        } else if (note) {
          const updated: Annotation = { ...note, note: value, updatedAt: Date.now() };
          await saveAnnotation(updated);
          annotations = annotations.map((entry) => (entry.id === updated.id ? updated : entry));
          note = updated;
        } else {
          const annotation = newAnnotation('note');
          annotation.note = value;
          await saveAnnotation(annotation);
          annotations = [...annotations, annotation];
          note = annotation;
        }
        storedNote = value;
        indexAnnotations();
        annotationsDirty = true;
        refreshNoteControls();
        return true;
      } catch (cause) {
        console.warn('Could not save the note.', cause);
        showStatus('Could not save the note.', 'error');
        return false;
      }
    });

  const removeNoteValue = (): Promise<boolean> =>
    queueNote(async () => {
      showStatus('');
      if (!note) {
        textarea.value = '';
        storedNote = '';
        refreshNoteControls();
        return true;
      }
      try {
        const id = note.id;
        await deleteAnnotation(id);
        annotations = annotations.filter((entry) => entry.id !== id);
        note = null;
        storedNote = '';
        textarea.value = '';
        indexAnnotations();
        annotationsDirty = true;
        refreshNoteControls();
        return true;
      } catch (cause) {
        console.warn('Could not remove the note.', cause);
        showStatus('Could not remove the note.', 'error');
        return false;
      }
    });

  // The sheet closes on the gesture. Waiting for the note write meant a slow or
  // stalled IndexedDB transaction on iOS left `closing` set and the dialog
  // permanently unclosable — which is what "Done does nothing" looked like. The
  // write still runs; the close no longer depends on it, and a failure is
  // reported after the sheet is gone instead of trapping it.
  const finish = (): void => {
    if (closing) return;
    closing = true;
    dialog.close();
    void saveNoteValue().then((saved) => {
      if (!saved) console.warn('A note could not be saved.');
    });
  };

  if (wordTab) wordTab.addEventListener('click', () => selectTab('word'));
  if (sentenceTab) {
    sentenceTab.addEventListener('click', () => selectTab('sentence'));
    tabs.addEventListener('keydown', (event: KeyboardEvent) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next =
        event.key === 'Home'
          ? 'word'
          : event.key === 'End'
            ? 'sentence'
            : activeTab === 'word'
              ? 'sentence'
              : 'word';
      selectTab(next);
    });
  }
  highlightButton.addEventListener('click', () => void toggleHighlight());
  if (wordHighlightButton) {
    wordHighlightButton.addEventListener('click', () => void toggleWordHighlight());
  }
  if (saveButton) saveButton.addEventListener('click', () => void saveWord());
  removeNote.addEventListener('click', () => void removeNoteValue());
  done.addEventListener('click', () => finish());
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    finish();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) finish();
  });
  // The write finishes after `close` now, so the repaint that shows a new mark
  // waits for it: `saveNoteValue` sets `annotationsDirty`, and this checks once
  // the sheet is gone. A close with nothing to write repaints immediately,
  // because the flag was already set by a highlight tap inside the sheet.
  const repaintWhenClean = (): void => {
    if (!annotationsDirty) return;
    if (noteSaving) {
      void noteSaving.then(() => {
        if (!annotationsDirty) return;
        annotationsDirty = false;
        rerenderReader();
      });
      return;
    }
    annotationsDirty = false;
    rerenderReader();
  };

  dialog.addEventListener('close', () => {
    dialog.remove();
    repaintWhenClean();
  });

  document.body.append(dialog);
  dialog.showModal();
  heading.focus();
}

function renderReader(options: { eagerImages?: boolean } = {}): void {
  if (!book || !chapter) return;
  revokeImageUrls();
  renderedBlocks = [];
  pairsById = new Map();
  paragraphRanges = new WeakMap();
  tapOrigin = null;

  const header = document.createElement('header');
  header.className = 'topbar';

  const heading = document.createElement('div');
  heading.className = 'heading';
  const title = document.createElement('h1');
  title.textContent = book.title;
  const byline = document.createElement('p');
  byline.textContent = book.author;
  heading.append(title, byline);

  const controls = document.createElement('div');
  controls.className = 'controls';

  const chaptersButton = document.createElement('button');
  chaptersButton.type = 'button';
  chaptersButton.className = 'secondary';
  chaptersButton.textContent = 'Chapters';
  chaptersButton.setAttribute('aria-label', 'Chapter list');
  chaptersButton.addEventListener('click', openChapters);

  /* Glyph-only: the bordered square with an arrow leaving it is the system
     share shape, and the reading bar has no room for a word between `Chapters`
     and `Aa`. Drawn, not typed, so the mark is the same in every font. */
  const shareButton = document.createElement('button');
  shareButton.type = 'button';
  shareButton.className = 'share-button';
  shareButton.setAttribute('aria-label', 'Share this chapter as text');
  shareButton.title = 'Share this chapter as text';
  const shareGlyph = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  shareGlyph.setAttribute('viewBox', '0 0 20 20');
  shareGlyph.setAttribute('width', '18');
  shareGlyph.setAttribute('height', '18');
  shareGlyph.setAttribute('fill', 'none');
  shareGlyph.setAttribute('stroke', 'currentColor');
  shareGlyph.setAttribute('stroke-width', '1.6');
  shareGlyph.setAttribute('stroke-linecap', 'round');
  shareGlyph.setAttribute('stroke-linejoin', 'round');
  shareGlyph.setAttribute('aria-hidden', 'true');
  const box = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  box.setAttribute('d', 'M6 7H4.5v10h11V7H14');
  const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  arrow.setAttribute('d', 'M10 12.5V2.5M6.5 6L10 2.5 13.5 6');
  shareGlyph.append(box, arrow);
  shareButton.append(shareGlyph);
  shareButton.addEventListener('click', openShare);

  const settingsButton = document.createElement('button');
  settingsButton.type = 'button';
  settingsButton.className = 'settings-button';
  settingsButton.textContent = 'Aa';
  settingsButton.setAttribute('aria-label', 'Reading settings');
  settingsButton.addEventListener('click', openSettings);

  const library = document.createElement('button');
  library.type = 'button';
  library.className = 'secondary';
  library.textContent = 'Library';
  library.setAttribute('aria-label', 'Back to library');
  library.addEventListener('click', () => void leaveReader());

  controls.append(chaptersButton, shareButton, settingsButton, library);
  const bar = document.createElement('div');
  bar.className = 'topbar-inner';
  bar.append(heading, controls);
  header.append(bar);

  // One language is the page's primary line: the document tag and the reader
  // container both carry it, so a reader that filters or picks a voice by the
  // declared language never sees a page labelled with a language it does not
  // contain. `Languages` and `Order` decide which line leads.
  const targetLeads =
    settings.languages === 'target' ||
    (settings.languages === 'both' && settings.languageOrder === 'target-first');
  const primaryLang = (targetLeads ? book.targetLang : book.sourceLang) || 'und';

  const main = document.createElement('main');
  main.className = 'reader';
  main.lang = primaryLang;
  main.addEventListener('pointerdown', (event) => {
    if (event.isPrimary) {
      tapOrigin = { x: event.clientX, y: event.clientY, at: performance.now() };
    }
  });
  main.addEventListener('click', (event) => handleReaderTap(event, main));

  const meta = document.createElement('p');
  meta.className = 'meta';
  // Diagnostics are chrome: reading the page aloud must speak the story, not
  // the parser's version tag in the wrong voice.
  meta.lang = 'en';
  meta.textContent = [
    `v${BUILD_INFO.version}`,
    `${book.sourceLang} → ${book.targetLang}`,
    `${book.stats.pairs.toLocaleString()} pairs`,
    `${book.stats.imageBlocks} image blocks`,
    `${book.stats.textOnlyBlocks} source-only`,
  ].join(' · ');
  meta.setAttribute('aria-hidden', 'true');
  main.append(meta);

  if (book.warnings.length > 0) {
    const warnings = document.createElement('ul');
    warnings.className = 'warnings';
    warnings.lang = 'en';
    warnings.setAttribute('aria-hidden', 'true');
    for (const warning of book.warnings) {
      const item = document.createElement('li');
      item.textContent = warning;
      warnings.append(item);
    }
    main.append(warnings);
  }

  const article = document.createElement('article');
  article.className = 'chapter';
  article.setAttribute('aria-label', chapter.label);

  for (const [blockIndex, block] of chapter.blocks.entries()) {
    if (block.type === 'pairs') {
      const firstPair = block.pairs[0];
      if (settings.displayMode === 'paragraph') {
        const paragraph = document.createElement('div');
        paragraph.className = 'paragraph';
        paragraph.dataset.pairId = firstPair.id;
        paragraph.dataset.bid = firstPair.bid;

        const derived = blockParagraph(block);
        const source = languageParagraph(book.sourceLang, 'src');
        appendRuns(source, derived.source, '');
        appendIpaPinyin(source, paragraphIpaPinyin(block), book.sourceLang);
        let target: HTMLElement | null = null;
        if (derived.target.length > 0) {
          target = languageParagraph(book.targetLang, 'tgt');
          appendRuns(target, derived.target, '');
        }
        appendLanguages(paragraph, source, target);

        for (const pair of block.pairs) pairsById.set(pair.id, pair);
        paragraphRanges.set(paragraph, derived.ranges);
        paintParagraphMarks(paragraph, derived.ranges);

        article.append(paragraph);
        renderedBlocks.push(paragraph);
      } else {
        for (const pair of block.pairs) {
          const pairElement = document.createElement('div');
          pairElement.className = 'pair';
          pairElement.dataset.pairId = pair.id;
          pairElement.dataset.bid = pair.bid;

          const source = languageParagraph(book.sourceLang, 'src');
          appendRuns(source, pair.sourceRuns, pair.source);
          appendIpaPinyin(source, pair.ipaPinyin, book.sourceLang);
          let target: HTMLElement | null = null;
          if (pair.target) {
            target = languageParagraph(book.targetLang, 'tgt');
            appendRuns(target, pair.targetRuns, pair.target);
          }
          appendLanguages(pairElement, source, target);
          pairsById.set(pair.id, pair);
          paintPairMarks(pairElement, pair);

          article.append(pairElement);
          renderedBlocks.push(pairElement);
        }
      }
    } else if (block.type === 'image') {
      const image = book.images[block.imageId];
      if (!image) continue;
      const figure = document.createElement('figure');
      const element = document.createElement('img');
      const url = URL.createObjectURL(image.blob);
      imageUrls.push(url);
      element.alt = block.alt;
      element.loading = options.eagerImages ? 'eager' : 'lazy';
      element.decoding = 'async';
      element.src = url;
      figure.append(element);
      article.append(figure);
    } else {
      const paragraph = document.createElement('p');
      paragraph.className = 'text-only';
      paragraph.lang = book.sourceLang;
      appendRuns(paragraph, block.runs, block.text);
      const pair: Pair = {
        id: textPairId(chapter.path, blockIndex),
        bid: '',
        source: block.text,
        target: '',
        sourceRuns: block.runs,
      };
      paragraph.dataset.pairId = pair.id;
      pairsById.set(pair.id, pair);
      paintTextMarks(paragraph, pair);
      article.append(paragraph);
      // A pairless chapter (a plain book) has no other anchor; a jacket line
      // inside a bilingual chapter stays out of position tracking.
      if (chapter.pairCount === 0) renderedBlocks.push(paragraph);
    }
  }

  main.append(article);

  // The edition glossary is a word list, not prose: its chapter offers the one
  // bulk write in the app. Every entry becomes a card in this book's deck,
  // skipping headwords the deck already holds, and the button says the number
  // that will actually appear. The preview is read before the tap so a slow
  // store cannot make the button lie.
  const glossaryCandidates: GlossaryCandidate[] = [];
  for (const block of chapter.blocks) {
    if (block.type !== 'pairs' || block.kind !== 'glossary') continue;
    for (const pair of block.pairs) {
      if (!pair.source) continue;
      glossaryCandidates.push({
        pairId: pair.id,
        side: 'source',
        start: 0,
        end: pair.source.length,
        term: pair.source,
        surface: pair.source,
        context: pair.source,
        translation: pair.target,
        entry: pair.target,
      });
    }
  }
  if (glossaryCandidates.length > 0) {
    const batch = document.createElement('button');
    batch.type = 'button';
    batch.className = 'glossary-add';
    batch.textContent = `Add ${glossaryCandidates.length} to Words`;
    batch.disabled = false;
    let busy = false;
    batch.addEventListener('click', () => {
      if (busy) return;
      void (async () => {
        busy = true;
        batch.disabled = true;
        const activeBook = book;
        if (!activeBook) return;
        try {
          const deck = await listVocabularyForPair(
            activeBook.sourceLang,
            activeBook.targetLang,
          );
          const { add, skipped } = planGlossaryBatch(
            glossaryCandidates,
            deck,
            activeBook.sourceLang,
            activeBook.targetLang,
          );
          if (add.length > 0) {
            const now = Date.now();
            await saveVocabularyEntries(
              add.map((candidate, index) => ({
                id: `word-${now.toString(36)}-${index}-${crypto.randomUUID().slice(0, 8)}`,
                bookId: activeBook.id,
                bookTitle: activeBook.title,
                sourceLang: activeBook.sourceLang,
                targetLang: activeBook.targetLang,
                chapterLabel: chapter?.label ?? '',
                pairId: candidate.pairId,
                side: candidate.side,
                start: candidate.start,
                end: candidate.end,
                term: candidate.term,
                surface: candidate.surface,
                context: candidate.context,
                translation: candidate.translation,
                entry: candidate.entry,
                glossSource: 'book' as const,
                glossId: candidate.glossId,
                status: 'new' as const,
                tags: [],
                createdAt: now + index,
              })),
            );
          }
          batch.setAttribute('aria-live', 'polite');
          batch.textContent =
            add.length > 0
              ? `Added ${add.length} ${add.length === 1 ? 'word' : 'words'} ✓${
                  skipped > 0 ? ` · ${skipped} already saved` : ''
                }`
              : 'All in Words already';
        } catch (cause) {
          console.warn('Could not add the glossary to Words.', cause);
          batch.textContent = 'Could not add these words.';
          busy = false;
          batch.disabled = false;
        }
      })();
    });
    main.append(batch);
  }

  const end = document.createElement('p');
  end.className = 'chapter-end';
  end.textContent = 'End of chapter';
  end.lang = 'en';
  end.setAttribute('aria-hidden', 'true');
  main.append(end);

  const currentIndex = chapter.index;
  const nextChapter = book.chapters.find(
    (candidate) => candidate.index === currentIndex + 1,
  );
  if (nextChapter) {
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'next-chapter';
    next.textContent = 'Next Chapter';
    next.setAttribute('aria-label', `Next chapter: ${nextChapter.label}`);
    next.addEventListener('click', () => void openChapter(nextChapter));
    main.append(next);
  }

  chrome.replaceChildren(header);
  app.replaceChildren(main);
  // The document's own language is what a screen reader or an OS page reader
  // (`Speak Screen`) picks its voice from before it reaches the first line.
  // It must be a language the page actually contains: with `Translation only`
  // the old fixed source tag declared a language the reader could not find.
  document.documentElement.lang = primaryLang;
}

/**
 * iOS can reject the first IndexedDB open while a service worker swaps bundles.
 * Defaulting at once would paint sentence mode over a stored `paragraph`, and the
 * next setting change would overwrite the record with defaults, so retry first.
 */
async function loadStoredSettings(attempts = 4): Promise<ReaderSettings> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await loadSettings();
    } catch (cause) {
      if (attempt >= attempts) throw cause;
      const delay = Promise.withResolvers<void>();
      setTimeout(delay.resolve, attempt * 150);
      await delay.promise;
    }
  }
}

async function boot(): Promise<void> {
  try {
    settings = await loadStoredSettings();
  } catch (cause) {
    console.warn('Could not read reader settings; using defaults.', cause);
    settings = { ...DEFAULT_SETTINGS };
  }
  logFull = settings.diagnostics === 'detailed';
  setDetailedLog(logFull);
  logAction('boot', 'App started', formatBuildTag(BUILD_INFO));
  applySettings();

  app.addEventListener('scroll', handleScroll, { passive: true });
  sheetGestureGuard();
  // Scrolling, a tap, and a key press all record reading activity; a session
  // counts the span to the last of them.
  document.addEventListener('pointerdown', touchReadingSession, {
    passive: true,
    capture: true,
  });
  document.addEventListener('keydown', touchReadingSession);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void endReadingSession('idle');
      void flushPosition();
      void flushSettings();
    } else if (book) {
      // Returning from another app is a new session; the hidden one already
      // took its grace minute, so the gap is never counted as reading.
      beginReadingSession(book.id);
    }
  });
  window.addEventListener('pagehide', () => {
    void endReadingSession('idle');
    void flushPosition();
    void flushSettings();
  });

  await renderLibrary();
}

function showUpdateToast(applyUpdate: () => Promise<void>): void {
  if (document.querySelector('.update-toast')) return;

  const toast = document.createElement('div');
  toast.className = 'update-toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');

  const message = document.createElement('p');
  message.textContent = 'A new version of Linguet is ready.';

  const reload = document.createElement('button');
  reload.type = 'button';
  reload.textContent = 'Reload';
  reload.addEventListener('click', async () => {
    reload.disabled = true;
    reload.textContent = 'Reloading…';
    try {
      await applyUpdate();
    } catch (cause) {
      console.warn('Could not apply the app update.', cause);
      reload.disabled = false;
      reload.textContent = 'Reload';
    }
  });

  toast.append(message, reload);
  document.body.append(toast);
}

registerSW({
  immediate: true,
  onNeedReload() {
    showUpdateToast(async () => {
      await Promise.all([flushPosition(), flushSettings()]);
      window.location.reload();
    });
  },
  onRegisterError(cause) {
    console.warn('Could not register the service worker.', cause);
  },
});

installLogCapture();
// Settings arrive asynchronously; until then only failures are kept.
void boot();
