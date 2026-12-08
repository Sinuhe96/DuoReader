import { DEFAULT_FONT_ID, normalizeFontId } from './fonts';
import type {
  DiagnosticsMode,
  DisplayMode,
  IpaPinyinMode,
  LanguageOrder,
  LanguagesMode,
  ReaderPalette,
  ReaderSettings,
  ReaderTheme,
} from './types';

export const SETTINGS_KEY = 'reader';

/** Synchronous copy of the resolved palette, read by the boot shim in index.html. */
export const THEME_HINT_KEY = 'duoreader.theme';

export const DEFAULT_SETTINGS: ReaderSettings = {
  fontSize: 18,
  lineHeight: 1.5,
  theme: 'system',
  fontFamily: DEFAULT_FONT_ID,
  displayMode: 'sentence',
  languages: 'both',
  languageOrder: 'source-first',
  ipaPinyin: 'off',
  diagnostics: 'basic',
};

/** The `Text size` slider's one range; the reader renders `--reader-size` in px. */
export const FONT_SIZE_MIN = 16;
export const FONT_SIZE_MAX = 28;

export const THEME_COLORS: Record<ReaderPalette, string> = {
  light: '#faf8f4',
  sepia: '#f1e6d2',
  dark: '#171411',
};

export const THEMES: { id: ReaderTheme; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'dark', label: 'Dark' },
];

export const DISPLAY_MODES: { id: DisplayMode; label: string }[] = [
  { id: 'sentence', label: 'Sentence' },
  { id: 'paragraph', label: 'Paragraph' },
];

export const LANGUAGE_ORDERS: { id: LanguageOrder; label: string }[] = [
  { id: 'source-first', label: 'Source first' },
  { id: 'target-first', label: 'Translation first' },
];

export const LANGUAGE_MODES: { id: LanguagesMode; label: string }[] = [
  { id: 'both', label: 'Both languages' },
  { id: 'source', label: 'Source only' },
  { id: 'target', label: 'Translation only' },
];

export const IPA_PINYIN_MODES: { id: IpaPinyinMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'sentence', label: 'Above source' },
];

export function resolveTheme(theme: ReaderTheme, systemIsDark: boolean): ReaderPalette {
  if (theme !== 'system') return theme;
  return systemIsDark ? 'dark' : 'light';
}

function isTheme(value: unknown): value is ReaderTheme {
  return value === 'light' || value === 'sepia' || value === 'dark' || value === 'system';
}

function isDisplayMode(value: unknown): value is DisplayMode {
  return value === 'sentence' || value === 'paragraph';
}

function isLanguageOrder(value: unknown): value is LanguageOrder {
  return value === 'source-first' || value === 'target-first';
}

function isLanguagesMode(value: unknown): value is LanguagesMode {
  return value === 'both' || value === 'source' || value === 'target';
}

function isIpaPinyinMode(value: unknown): value is IpaPinyinMode {
  return value === 'off' || value === 'sentence';
}

function isDiagnosticsMode(value: unknown): value is DiagnosticsMode {
  return value === 'basic' || value === 'detailed';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function normalizeSettings(value: unknown): ReaderSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const raw = value as Partial<ReaderSettings>;
  // 0.8.0 stored `translation: boolean`; it migrates onto the three-state mode.
  // Before 0.22.0 the pronunciation mode was stored as `pinyin`.
  const legacy = raw as { translation?: unknown; pinyin?: unknown };

  const fontSize = finiteNumber(raw.fontSize);
  const lineHeight = finiteNumber(raw.lineHeight);
  const theme = raw.theme;

  return {
    fontSize:
      fontSize === undefined
        ? DEFAULT_SETTINGS.fontSize
        : clamp(Math.round(fontSize), FONT_SIZE_MIN, FONT_SIZE_MAX),
    lineHeight:
      lineHeight === undefined
        ? DEFAULT_SETTINGS.lineHeight
        : clamp(Math.round(lineHeight * 10) / 10, 1.3, 1.9),
    theme: isTheme(theme) ? theme : DEFAULT_SETTINGS.theme,
    fontFamily: normalizeFontId(raw.fontFamily),
    displayMode: isDisplayMode(raw.displayMode)
      ? raw.displayMode
      : DEFAULT_SETTINGS.displayMode,
    languages: isLanguagesMode(raw.languages)
      ? raw.languages
      : legacy.translation === false
        ? 'source'
        : DEFAULT_SETTINGS.languages,
    languageOrder: isLanguageOrder(raw.languageOrder)
      ? raw.languageOrder
      : DEFAULT_SETTINGS.languageOrder,
    ipaPinyin: isIpaPinyinMode(raw.ipaPinyin)
      ? raw.ipaPinyin
      : isIpaPinyinMode(legacy.pinyin)
        ? legacy.pinyin
        : DEFAULT_SETTINGS.ipaPinyin,
    diagnostics: isDiagnosticsMode(raw.diagnostics)
      ? raw.diagnostics
      : DEFAULT_SETTINGS.diagnostics,
  };
}
