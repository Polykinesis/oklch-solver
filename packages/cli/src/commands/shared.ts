/**
 * What every command returns, and the file reads they share.
 *
 * Commands return values and never exit. `cli.ts` maps the kind to an exit code, which
 * keeps the 0 / 1 / 2 / 4 contract in one place and every command testable without a process.
 */
import { readFile } from 'node:fs/promises';
import type { SolverConfig } from '@polykinesis/oklch-solver';
import type { ConfigError, ParseResult } from '../config.ts';
import { parseConfig } from '../config.ts';

export type CommandOutcome =
  /** Everything checked holds. Exit 0. */
  | { readonly kind: 'pass'; readonly output: string }
  /** The input was valid and at least one constraint does not hold. Exit 1. */
  | { readonly kind: 'unmet'; readonly output: string }
  /** The input could not be used. Exit 2. */
  | { readonly kind: 'invalid'; readonly errors: readonly ConfigError[] }
  /** A paid feature was asked for without a valid key (see key.ts). Exit 4. */
  | { readonly kind: 'needs-key'; readonly errors: readonly ConfigError[] };

export function invalid(error: ConfigError): CommandOutcome {
  return { kind: 'invalid', errors: [error] };
}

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

/** Read and validate a config file. Errors are prefixed with the file, as a linter does. */
export async function loadConfig(path: string): Promise<ParseResult<SolverConfig>> {
  const text = await readText(path, '<config>');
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

  const result = parseConfig(document);
  if (result.kind === 'valid') return result;
  return {
    kind: 'invalid',
    errors: result.errors.map((error) => ({ ...error, path: `${path}: ${error.path}` })),
  };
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
