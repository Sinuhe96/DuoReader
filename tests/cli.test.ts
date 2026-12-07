import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { parseArgs, resolveInputPath, splitSections, type ParseArgsOptions } from '../tools/lib/cli';

const usage = 'usage';
const spec: ParseArgsOptions = {
  values: { target: true, refrains: true },
  switches: { force: true },
  usage,
};

describe('CLI option parsing', () => {
  it('keeps options out of the positional list wherever they appear', () => {
    expect(parseArgs(['case', '--target', 'de', 'rows.jsonl'], spec)).toEqual({
      positionals: ['case', 'rows.jsonl'],
      flags: { target: 'de' },
      switches: {},
    });
    expect(parseArgs(['--target', 'de', 'case'], spec).positionals).toEqual(['case']);
  });

  it('accepts --name=value and boolean switches', () => {
    expect(parseArgs(['case', '--target=de', '--force'], spec)).toEqual({
      positionals: ['case'],
      flags: { target: 'de' },
      switches: { force: true },
    });
  });

  it('treats everything after -- as positional', () => {
    expect(parseArgs(['--', '--target', 'de'], spec).positionals).toEqual(['--target', 'de']);
  });

  it('rejects an unknown option or a missing value instead of guessing', () => {
    expect(() => parseArgs(['--nope'], spec)).toThrow('unknown option --nope');
    expect(() => parseArgs(['--target'], spec)).toThrow('option --target needs a value');
    expect(() => parseArgs(['--target', '--force'], spec)).toThrow('option --target needs a value');
    expect(() => parseArgs(['--force=yes'], spec)).toThrow('option --force takes no value');
  });
});

describe('CLI path resolution', () => {
  it('resolves a bare name inside the case directory, not the cwd', () => {
    expect(resolveInputPath('out/case', 'rows.jsonl')).toBe(join('out/case', 'rows.jsonl'));
  });

  it('keeps absolute paths and existing paths with separators', () => {
    const absolute = join(tmpdir(), 'rows.jsonl');
    expect(resolveInputPath('out/case', absolute)).toBe(absolute);

    const dir = mkdtempSync(join(process.cwd(), 'duoreader-cli-'));
    try {
      const file = join(dir, 'rows.jsonl');
      writeFileSync(file, '');
      expect(resolveInputPath('out/case', `${dir.split(/[\\/]/).pop()}/rows.jsonl`)).toBe(
        `${dir.split(/[\\/]/).pop()}/rows.jsonl`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to the case directory for a path that does not exist as typed', () => {
    expect(resolveInputPath('out/case', 'missing/rows.jsonl')).toBe(join('out/case', 'missing/rows.jsonl'));
  });
});

describe('pasted multi-file returns', () => {
  const headers = { 'rows.jsonl': 'rows', 'vocabulary.jsonl': 'vocabulary' };

  it('takes text before the first header as the primary section', () => {
    expect(splitSections('{"id":1}\nvocabulary.jsonl\n{"source":"x"}', headers, 'rows')).toEqual({
      rows: '{"id":1}',
      vocabulary: '{"source":"x"}',
    });
  });

  it('strips a BOM, accepts CRLF, and appends repeated sections', () => {
    expect(splitSections('\uFEFFrows.jsonl\r\n{"id":1}\r\nrows.jsonl\r\n{"id":2}', headers, 'rows')).toEqual({
      rows: '{"id":1}\n{"id":2}',
      vocabulary: '',
    });
  });
});
