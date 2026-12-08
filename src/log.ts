/**
 * A small, bounded, in-memory activity log.
 *
 * The app has had three failures that CI could not reproduce — a sheet that
 * would not close, a Words sheet that took a second to open, and a reader that
 * slowed down after use. None of them left evidence because `console.warn`
 * scrolls away. This keeps the last few hundred entries in memory (no I/O, no
 * network) so a reader who reports one can hand over what actually happened.
 *
 * Two levels:
 * - `basic` records failures only: caught exceptions and unhandled rejections.
 * - `detailed` also records user actions and their timings.
 *
 * The core here is pure, so formatting and the ring limit are unit-tested.
 */

export type LogLevel = 'error' | 'warn' | 'info';

export interface LogEntry {
  /** Milliseconds since the page loaded; `at` keeps the wall clock. */
  t: number;
  at: number;
  level: LogLevel;
  area: string;
  message: string;
  detail?: string;
}

export interface LogMeta {
  version: string;
  build: number;
  commit: string;
  dirty: boolean;
  userAgent: string;
  /** Persisted as the preferred level, so an export states what was captured. */
  detailed: boolean;
}

/** Long enough to diagnose a sequence, short enough to stay free. */
export const LOG_LIMIT = 400;
/** One entry's detail is truncated; a stack or a book payload is not a log. */
export const LOG_DETAIL_LIMIT = 600;

const ENTRY_LIMIT = LOG_LIMIT;
let entries: LogEntry[] = [];
let verbose = false;
/** Absolute page-load origin, so `t` is readable in an export. */
const origin = Date.now() - (typeof performance === 'object' ? performance.now() : 0);

export function setDetailedLog(on: boolean): void {
  verbose = on;
}

export function isDetailedLog(): boolean {
  return verbose;
}

/** Split and cap a detail string so one huge value cannot crowd the buffer. */
export function trimDetail(text: unknown): string | undefined {
  if (text === undefined || text === null) return undefined;
  const value = typeof text === 'string' ? text : describeValue(text);
  const oneLine = value.replace(/\s+/g, ' ').trim();
  if (!oneLine) return undefined;
  return oneLine.length > LOG_DETAIL_LIMIT
    ? `${oneLine.slice(0, LOG_DETAIL_LIMIT - 1)}…`
    : oneLine;
}

/** A compact, never-throwing rendering of a thrown value or log argument. */
export function describeValue(value: unknown): string {
  try {
    if (value instanceof Error) {
      return value.stack ? `${value.name}: ${value.message}\n${value.stack}` : `${value.name}: ${value.message}`;
    }
    if (value instanceof DOMException) return `${value.name}: ${value.message}`;
    if (typeof value === 'string') return value;
    if (typeof value === 'object' && value !== null) {
      const json = JSON.stringify(value);
      return json ?? String(value);
    }
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

function push(entry: LogEntry): void {
  entries.push(entry);
  if (entries.length > ENTRY_LIMIT) entries = entries.slice(entries.length - ENTRY_LIMIT);
}

/** Record an action. Dropped unless detailed logging is on. */
export function logAction(area: string, message: string, detail?: unknown): void {
  if (!verbose) return;
  const now = Date.now();
  push({
    t: Math.round(now - origin),
    at: now,
    level: 'info',
    area,
    message,
    detail: trimDetail(detail),
  });
}

/** Record a failure. Always kept, at either level. */
export function logProblem(
  level: Exclude<LogLevel, 'info'>,
  area: string,
  message: string,
  detail?: unknown,
): void {
  const now = Date.now();
  push({
    t: Math.round(now - origin),
    at: now,
    level,
    area,
    message,
    detail: trimDetail(detail),
  });
}

/**
 * Time one action and log how long it took. The timing is what makes "it feels
 * slow after a while" measurable: the entry carries the duration next to the
 * deck size or chapter count that caused it.
 */
export async function logTimed<T>(
  area: string,
  message: string,
  work: () => Promise<T>,
  detail?: () => unknown,
): Promise<T> {
  if (!verbose) return work();
  const start = performance.now();
  try {
    const result = await work();
    logAction(area, message, `${Math.round(performance.now() - start)} ms${detail ? ` · ${describeValue(detail())}` : ''}`);
    return result;
  } catch (cause) {
    logProblem('error', area, `${message} failed`, `${Math.round(performance.now() - start)} ms · ${describeValue(cause)}`);
    throw cause;
  }
}

/** The same, for synchronous work whose duration matters (a list render). */
export function logTimer(area: string, message: string, work: () => void, detail?: () => unknown): void {
  if (!verbose) {
    work();
    return;
  }
  const start = performance.now();
  try {
    work();
  } finally {
    logAction(
      area,
      message,
      `${Math.round(performance.now() - start)} ms${detail ? ` · ${describeValue(detail())}` : ''}`,
    );
  }
}

export function logEntries(): readonly LogEntry[] {
  return entries;
}

export function clearLog(): void {
  entries = [];
}

/** One export: what was running, then every entry oldest first. */
export function formatLog(meta: LogMeta, list: readonly LogEntry[] = entries): string {
  const lines: string[] = [];
  lines.push('Linguet diagnostics');
  lines.push(`version ${meta.version} · build ${meta.build}${meta.dirty ? ' (dirty)' : ''} · commit ${meta.commit}`);
  lines.push(`captured ${new Date().toISOString()} · level ${meta.detailed ? 'detailed' : 'basic'}`);
  lines.push(`agent ${meta.userAgent}`);
  lines.push(`entries ${list.length}`);
  lines.push('');
  for (const entry of list) {
    const stamp = new Date(entry.at).toISOString().slice(11, 23);
    const level = entry.level.toUpperCase().padEnd(5);
    lines.push(`+${String(entry.t).padStart(8)}ms ${stamp} ${level} ${entry.area}: ${entry.message}`);
    if (entry.detail) lines.push(`          ${entry.detail}`);
  }
  if (list.length === 0) lines.push('(nothing recorded)');
  lines.push('');
  return lines.join('\n');
}

/**
 * Take over `console.warn`/`console.error` so every existing failure site is
 * captured without touching it, and start listening for what never reaches a
 * `catch`: a thrown handler and an unhandled rejection. Safe to call once.
 */
export function installLogCapture(): void {
  const originalWarn = console.warn.bind(console);
  const originalError = console.error.bind(console);
  console.warn = (...args: unknown[]): void => {
    logProblem('warn', 'console', describeValue(args[0]), args.slice(1));
    originalWarn(...args);
  };
  console.error = (...args: unknown[]): void => {
    logProblem('error', 'console', describeValue(args[0]), args.slice(1));
    originalError(...args);
  };

  window.addEventListener('error', (event) => {
    logProblem('error', 'window', 'Uncaught error', {
      message: event.message,
      source: event.filename,
      line: event.lineno,
      error: event.error,
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    logProblem('error', 'window', 'Unhandled rejection', describeValue(event.reason));
  });
}
