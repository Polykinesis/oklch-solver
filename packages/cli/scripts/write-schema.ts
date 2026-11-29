/**
 * Writes the JSON schemas in `packages/cli/schema/` from the zod schemas the CLI validates
 * with: `config.schema.json` from `src/config.ts`, `pairs.schema.json` from `src/pairs.ts`.
 *
 * `--check` compares instead of writing and exits 1 on drift, so `pnpm check` fails when
 * a committed file, which is what editors and the published package see, no longer
 * matches what the CLI validates with. The files are generated: Prettier ignores them, and
 * the fix for a failure is `pnpm schema:write`, never a hand edit.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { configJsonSchema } from '../src/config.ts';
import { pairsJsonSchema } from '../src/pairs.ts';

const SCHEMAS: readonly {
  readonly file: string;
  readonly source: string;
  readonly schema: unknown;
}[] = [
  { file: 'config.schema.json', source: 'src/config.ts', schema: configJsonSchema },
  { file: 'pairs.schema.json', source: 'src/pairs.ts', schema: pairsJsonSchema },
];

const check = process.argv.includes('--check');
let drifted = false;

for (const { file, source, schema } of SCHEMAS) {
  const target = new URL(`../schema/${file}`, import.meta.url);
  const expected = `${JSON.stringify(schema, null, 2)}\n`;
  if (check) {
    let current: string | undefined;
    try {
      current = await readFile(target, 'utf8');
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
    if (current !== expected) {
      drifted = true;
      process.stderr.write(
        `packages/cli/schema/${file} is ${current === undefined ? 'missing' : 'out of date'}. Run: pnpm schema:write\n`,
      );
    } else {
      process.stdout.write(`schema: ${file} matches ${source}\n`);
    }
  } else {
    await mkdir(new URL('.', target), { recursive: true });
    await writeFile(target, expected);
    process.stdout.write(`schema: wrote packages/cli/schema/${file}\n`);
  }
}

if (drifted) process.exit(1);
