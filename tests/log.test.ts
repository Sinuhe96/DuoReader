import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearLog,
  formatLog,
  isDetailedLog,
  LOG_DETAIL_LIMIT,
  LOG_LIMIT,
  logAction,
  logEntries,
  logProblem,
  logTimed,
  logTimer,
  setDetailedLog,
  trimDetail,
} from '../src/log';

const meta = {
  version: '0.28.0',
  build: 118,
  commit: '669847e',
  dirty: false,
  userAgent: 'test-agent',
  detailed: true,
};

beforeEach(() => {
  clearLog();
  setDetailedLog(false);
});

describe('diagnostics log', () => {
  it('keeps failures at the basic level and drops actions', () => {
    logAction('words', 'opened');
    logProblem('warn', 'storage', 'Could not save the note.');
    const list = logEntries();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ level: 'warn', area: 'storage' });
    expect(isDetailedLog()).toBe(false);
  });

  it('keeps actions once detailed logging is on', () => {
    setDetailedLog(true);
    logAction('words', 'Words opened', '2500 words · 320 ms');
    expect(logEntries()).toHaveLength(1);
    expect(logEntries()[0]).toMatchObject({
      level: 'info',
      message: 'Words opened',
      detail: '2500 words · 320 ms',
    });
  });

  it('drops the oldest entries past the limit', () => {
    setDetailedLog(true);
    for (let index = 0; index < LOG_LIMIT + 25; index += 1) logAction('test', `entry ${index}`);
    const list = logEntries();
    expect(list).toHaveLength(LOG_LIMIT);
    expect(list[0].message).toBe('entry 25');
    expect(list[list.length - 1].message).toBe(`entry ${LOG_LIMIT + 24}`);
  });

  it('collapses whitespace and truncates one oversized detail', () => {
    expect(trimDetail('a\n\n b   c')).toBe('a b c');
    expect(trimDetail('')).toBeUndefined();
    expect(trimDetail(undefined)).toBeUndefined();
    const long = trimDetail('x'.repeat(LOG_DETAIL_LIMIT + 100));
    expect(long).toHaveLength(LOG_DETAIL_LIMIT);
    expect(long?.endsWith('…')).toBe(true);
  });

  it('describes a thrown value and an object without throwing', () => {
    expect(trimDetail(new Error('boom'))).toContain('boom');
    expect(trimDetail({ a: 1 })).toBe('{"a":1}');
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(trimDetail(circular)).toBe('[object Object]');
  });

  it('records a duration for timed work and skips it when basic', async () => {
    await logTimed('words', 'read', async () => 1);
    expect(logEntries()).toHaveLength(0);

    setDetailedLog(true);
    const value = await logTimed('words', 'Words opened', async () => 7, () => '3 words');
    expect(value).toBe(7);
    expect(logEntries()[0].detail).toMatch(/^\d+ ms · 3 words$/);

    let rendered = 0;
    logTimer('words', 'List page drawn', () => {
      rendered += 40;
    }, () => '40 rows');
    expect(rendered).toBe(40);
    expect(logEntries()[1].detail).toMatch(/^\d+ ms · 40 rows$/);
  });

  it('records a failed timed action as an error and rethrows', async () => {
    setDetailedLog(true);
    await expect(
      logTimed('words', 'Export', async () => {
        throw new Error('no space');
      }),
    ).rejects.toThrow('no space');
    expect(logEntries()[0]).toMatchObject({ level: 'error', message: 'Export failed' });
    expect(logEntries()[0].detail).toContain('no space');
  });

  it('exports the build identity, the level, and every entry oldest first', () => {
    setDetailedLog(true);
    logAction('boot', 'App started');
    logProblem('error', 'storage', 'Could not save the note.', 'QuotaExceededError');
    const text = formatLog(meta);
    expect(text).toContain('version 0.28.0 · build 118 · commit 669847e');
    expect(text).toContain('level detailed');
    expect(text).toContain('agent test-agent');
    expect(text).toContain('entries 2');
    const bootAt = text.indexOf('boot: App started');
    const errorAt = text.indexOf('storage: Could not save the note.');
    expect(bootAt).toBeGreaterThan(-1);
    expect(errorAt).toBeGreaterThan(bootAt);
    expect(text).toContain('QuotaExceededError');
  });

  it('says so when nothing was captured', () => {
    expect(formatLog({ ...meta, detailed: false })).toContain('(nothing recorded)');
    expect(formatLog(meta)).toContain('level detailed');
  });
});
