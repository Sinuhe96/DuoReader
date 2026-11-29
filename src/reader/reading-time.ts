/**
 * Reading-time arithmetic. It is deliberately separate from the clock and the
 * database so the rounding rules can be unit-tested.
 *
 * A session is credited with the span from the book opening to the reader's
 * last interaction (scroll, tap, key), rounded up to whole minutes, plus one
 * grace minute: the reader can look at the last page for a moment without
 * touching the screen. The span is measured in whole seconds, so opening a
 * book and leaving again immediately credits the single grace minute, not two.
 */
export const READING_GRACE_MS = 60_000;

/** Local calendar day as `YYYY-MM-DD`; daily totals are keyed by it. */
export function localDateKey(timestamp: number): string {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Minutes a session is worth. The span is rounded up to whole minutes. A
 * session ended by an interaction (leaving the reader, opening another book)
 * keeps exactly that span; one ended by the app going away (screen off,
 * hidden, page dismissed) adds the grace minute, because the reader may have
 * read on without touching the screen.
 */
export function sessionReadingMinutes(
  startedAt: number,
  lastInteractionAt: number,
  endedByInteraction: boolean,
): number {
  const elapsed = Math.max(0, lastInteractionAt - startedAt);
  return Math.ceil(elapsed / 60_000) + (endedByInteraction ? 0 : 1);
}

/** Whole minutes for a stored second count; the display never rounds down. */
export function formatReadingTime(seconds: number): string {
  const minutes = Math.max(0, Math.ceil(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
