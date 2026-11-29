import { describe, expect, it } from 'vitest';
import {
  formatReadingTime,
  localDateKey,
  sessionReadingMinutes,
} from '../src/reader/reading-time';

describe('reading time', () => {
  it('keys a day by the local calendar date, not UTC', () => {
    expect(localDateKey(new Date(2026, 0, 5, 23, 59).getTime())).toBe('2026-01-05');
    expect(localDateKey(new Date(2026, 10, 29, 0, 0).getTime())).toBe('2026-11-29');
  });

  it('credits the rounded-up span plus one grace minute', () => {
    const start = 1_000_000;
    expect(sessionReadingMinutes(start, start)).toBe(1);
    expect(sessionReadingMinutes(start, start + 1_000)).toBe(2);
    expect(sessionReadingMinutes(start, start + 60_000)).toBe(2);
    expect(sessionReadingMinutes(start, start + 61_000)).toBe(3);
    expect(sessionReadingMinutes(start, start + 200_000)).toBe(5);
    // A clock that jumps backwards cannot produce a negative session.
    expect(sessionReadingMinutes(start, start - 5_000)).toBe(1);
  });

  it('formats stored seconds upward', () => {
    expect(formatReadingTime(0)).toBe('0 min');
    expect(formatReadingTime(1)).toBe('1 min');
    expect(formatReadingTime(60)).toBe('1 min');
    expect(formatReadingTime(61)).toBe('2 min');
    expect(formatReadingTime(3600)).toBe('1 h');
    expect(formatReadingTime(3660)).toBe('1 h 1 min');
    expect(formatReadingTime(7200)).toBe('2 h');
  });
});
