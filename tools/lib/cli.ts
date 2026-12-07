/**
 * Shared command-line grammar and path rules for every user-facing tool.
 *
 * A person types a command approximately, so options may appear anywhere, a
 * missing optional path falls back to its documented default, and a filename
 * is resolved against the case directory the user already named — not silently
 * against the current working directory.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string>;
  switches: Record<string, true>;
}

export interface ParseArgsOptions {
  /** Options that consume the next token (or `--name=value`). */
  values: Record<string, true>;
  /** Boolean options that consume nothing. */
  switches?: Record<string, true>;
  /** Printed on an unknown option or a missing value. */
  usage: string;
}

/**
 * Split options from positionals. Options may appear before, between, or after
 * positionals; `--` ends option parsing; `--name=value` is equivalent to
 * `--name value`.
 */
export function parseArgs(args: string[], options: ParseArgsOptions): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string> = {};
  const switches: Record<string, true> = {};
  let optionsDone = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (optionsDone || !arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    if (arg === '--') {
      optionsDone = true;
      continue;
    }
    const body = arg.slice(2);
    const equals = body.indexOf('=');
    const name = equals >= 0 ? body.slice(0, equals) : body;
    const inline = equals >= 0 ? body.slice(equals + 1) : undefined;
    if (options.switches?.[name]) {
      if (inline !== undefined) throw new Error(`option --${name} takes no value\n${options.usage}`);
      switches[name] = true;
      continue;
    }
    if (!options.values[name]) throw new Error(`unknown option --${name}\n${options.usage}`);
    let value = inline;
    if (value === undefined) {
      const next = args[index + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`option --${name} needs a value\n${options.usage}`);
      }
      value = next;
      index += 1;
    }
    flags[name] = value;
  }
  return { positionals, flags, switches };
}

/**
 * Resolve a human-supplied path:
 *
 * 1. absolute → as typed;
 * 2. contains a separator and exists as typed → as typed;
 * 3. otherwise → inside `baseDir`.
 *
 * A bare name therefore means “beside the case I named”, whether or not the
 * current directory has a file of that name.
 */
export function resolveInputPath(baseDir: string, value: string): string {
  if (isAbsolute(value)) return value;
  if (/[\\/]/.test(value) && existsSync(value)) return value;
  return join(baseDir, value);
}

/**
 * Split one paste that holds several returned files. A line exactly equal to a
 * known filename starts that section; text before the first header belongs to
 * `fallback`. Lines are returned without a BOM and with `\n` separators.
 */
export function splitSections(
  source: string,
  headers: Record<string, string>,
  fallback: string,
): Record<string, string> {
  const sections: Record<string, string[]> = {};
  for (const name of [fallback, ...Object.values(headers)]) {
    if (!sections[name]) sections[name] = [];
  }
  let current = sections[fallback];
  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const name = headers[line.trim()];
    if (name) {
      current = sections[name] ?? (sections[name] = []);
      continue;
    }
    current.push(line);
  }
  const result: Record<string, string> = {};
  for (const [name, lines] of Object.entries(sections)) result[name] = lines.join('\n');
  return result;
}

/** Read a text file, names its purpose in a missing-file error, and strip a BOM. */
export async function readText(path: string, label: string): Promise<string> {
  try {
    return (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`${label} not found: ${path}`);
    }
    throw error;
  }
}

/** Read JSON without mistaking malformed content for a missing file. */
export async function readJson<T>(path: string, label: string): Promise<T> {
  const text = await readText(path, label);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${label} is not valid JSON: ${path}`);
  }
}
