/**
 * `oklch-solver init [path]`: write the default config with a `$schema` pointer.
 *
 * Never overwrites. A config is the one file in this flow a person edits by hand.
 */
import { writeFile } from 'node:fs/promises';
import { defaultConfig } from '@polykinesis/oklch-solver';
import type { CommandOutcome } from './shared.ts';
import { errorCode, fsError, invalid, packageVersion } from './shared.ts';

export const DEFAULT_CONFIG_PATH = 'oklch-solver.json';

/**
 * Pinned to this CLI's version on jsDelivr, so the schema an editor validates against
 * is the one this binary parses with. Network fetch by the editor only; nothing runs.
 */
export function schemaUrl(version: string): string {
  return `https://cdn.jsdelivr.net/npm/@polykinesis/oklch-solver-cli@${version}/schema/config.schema.json`;
}

export interface InitOptions {
  readonly path: string;
  readonly json: boolean;
}

export async function init({ path, json }: InitOptions): Promise<CommandOutcome> {
  const document = { $schema: schemaUrl(await packageVersion()), ...defaultConfig };
  try {
    await writeFile(path, `${JSON.stringify(document, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    if (errorCode(error) === 'EEXIST') {
      return invalid({
        path: '[path]',
        got: JSON.stringify(path),
        expected: 'a path with no file at it',
        hint: 'init never overwrites. Delete the file or give another path.',
      });
    }
    const mapped = fsError(error, path, '[path]');
    if (mapped === undefined) throw error;
    return invalid({ ...mapped, expected: 'a path in a directory that exists' });
  }

  const output = json
    ? `${JSON.stringify({ ok: true, file: path }, null, 2)}\n`
    : `Wrote ${path}. Edit it, then run:\n\n  oklch-solver solve ${path} --out tokens\n`;
  return { kind: 'pass', output };
}
