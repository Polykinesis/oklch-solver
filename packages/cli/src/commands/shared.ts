/**
 * What every command returns, and the file reads they share.
 *
 * Commands return values and never exit. `cli.ts` maps the kind to an exit code, which
 * keeps the 0 / 1 / 2 / 4 contract in one place and every command testable without a process.
 */
import { readFile } from 'node:fs/promises';
import type { Oklch } from '@polykinesis/oklch-solver';
import { auditContrast, formatOklch, parseEmittedOklch } from '@polykinesis/oklch-solver';
import type { CliConfig, ConfigError, ParseResult } from '../config.ts';
import { parseConfig } from '../config.ts';
import type { PairsFile } from '../pairs.ts';
import { parsePairs } from '../pairs.ts';

/**
 * Every command, in the order usage errors list them. Here rather than in `cli.ts` so that
 * `help.ts` can key its pages by command without importing the entry point.
 */
export const COMMANDS = ['init', 'solve', 'audit', 'pairs', 'check', 'fit', 'help'] as const;
export type Command = (typeof COMMANDS)[number];

export type CommandOutcome =
  /** Everything checked holds. Exit 0. */
  | { readonly kind: 'pass'; readonly output: string }
  /** The input was valid and at least one constraint does not hold. Exit 1. */
  | { readonly kind: 'unmet'; readonly output: string }
  /** The input could not be used. Exit 2. */
  | { readonly kind: 'invalid'; readonly errors: readonly ConfigError[] }
  /** A paid feature was asked for without a valid key (see key.ts). Exit 4. */
  | { readonly kind: 'needs-key'; readonly errors: readonly ConfigError[] };

/** Headroom over a requested ratio, as `SOLVE_TARGETS.foreground` carries over 4.5. */
export const HEADROOM = 0.1;
/** Black on white. A target is never above it. */
export const MAX_RATIO = 21;

/**
 * The audit's verdict on a colour as it would be emitted: format, re-read, grade. Used by
 * every command that moves a colour (`fit`, `check --fix`), so what they report is the
 * ratio of the string they hand back, by the audit's maths, not the solver's.
 */
export function gradeEmitted(color: Oklch, background: Oklch): number {
  const emitted = parseEmittedOklch(formatOklch(color));
  if (emitted === null) {
    throw new Error(`The library emitted a value its own audit cannot read: ${formatOklch(color)}`);
  }
  return auditContrast(emitted, background);
}

export function invalid(error: ConfigError): CommandOutcome {
  return { kind: 'invalid', errors: [error] };
}

/** A path as one shell word, single-quoted unless it is plain, for a command to paste. */
export const shellWord = (path: string): string =>
  /^[\w./@:-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`;

/** Node's errno code, if `error` carries one. */
export function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

/** Filesystem failures a user can fix. Anything else is not theirs to fix, so it throws. */
const USER_FS_ERRORS: Readonly<Record<string, string>> = {
  ENOENT: 'There is no file at that path.',
  EISDIR: 'That path is a directory.',
  EEXIST: 'That path is a file, not a directory.',
  EACCES: 'That file cannot be read with your permissions.',
  ENOTDIR: 'Part of that path is a file, not a directory.',
};

export function fsError(error: unknown, path: string, where: string): ConfigError | undefined {
  const code = errorCode(error);
  const hint = code === undefined ? undefined : USER_FS_ERRORS[code];
  if (hint === undefined) return undefined;
  return { path: where, got: JSON.stringify(path), expected: 'a readable file', hint };
}

export async function readText(path: string, where: string): Promise<ParseResult<string>> {
  try {
    return { kind: 'valid', value: await readFile(path, 'utf8') };
  } catch (error) {
    const mapped = fsError(error, path, where);
    if (mapped === undefined) throw error;
    return { kind: 'invalid', errors: [mapped] };
  }
}

/**
 * Read a JSON document and validate it. Errors are prefixed with the file, as a linter does.
 * `where` names the argument when the file itself cannot be read.
 */
async function loadJson<T>(
  path: string,
  where: string,
  validate: (document: unknown) => ParseResult<T>,
): Promise<ParseResult<T>> {
  const text = await readText(path, where);
  if (text.kind === 'invalid') return text;

  let document: unknown;
  try {
    document = JSON.parse(text.value);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return {
      kind: 'invalid',
      errors: [
        { path, got: 'text that is not JSON', expected: 'a JSON object', hint: error.message },
      ],
    };
  }

  const result = validate(document);
  if (result.kind === 'valid') return result;
  return {
    kind: 'invalid',
    errors: result.errors.map((error) => ({ ...error, path: `${path}: ${error.path}` })),
  };
}

export function loadConfig(path: string): Promise<ParseResult<CliConfig>> {
  return loadJson(path, '<config>', parseConfig);
}

export function loadPairs(path: string): Promise<ParseResult<PairsFile>> {
  return loadJson(path, '<pairs.json>', parsePairs);
}

/** The CLI's own version, read at run time so `dist/` and `src/` agree without a build step. */
export async function packageVersion(): Promise<string> {
  const text = await readFile(new URL('../../package.json', import.meta.url), 'utf8');
  const manifest: unknown = JSON.parse(text);
  if (
    typeof manifest === 'object' &&
    manifest !== null &&
    'version' in manifest &&
    typeof manifest.version === 'string'
  ) {
    return manifest.version;
  }
  throw new Error('packages/cli/package.json has no version string.');
}
