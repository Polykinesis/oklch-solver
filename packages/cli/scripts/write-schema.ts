/**
 * Writes `packages/cli/schema/config.schema.json` from the zod schema in `src/config.ts`.
 *
 * `--check` compares instead of writing and exits 1 on drift, so `pnpm check` fails when
 * the committed file, which is what editors and the published package see, no longer
 * matches what the CLI validates with. The file is generated: Prettier ignores it, and the
 * fix for a failure is `pnpm schema:write`, never a hand edit.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { configJsonSchema } from '../src/config.ts';

const target = new URL('../schema/config.schema.json', import.meta.url);
const expected = `${JSON.stringify(configJsonSchema, null, 2)}\n`;

if (process.argv.includes('--check')) {
  let current: string | undefined;
  try {
    current = await readFile(target, 'utf8');
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  if (current !== expected) {
    process.stderr.write(
      `packages/cli/schema/config.schema.json is ${current === undefined ? 'missing' : 'out of date'}. Run: pnpm schema:write\n`,
    );
    process.exit(1);
  }
  process.stdout.write('schema: config.schema.json matches src/config.ts\n');
} else {
  await mkdir(new URL('.', target), { recursive: true });
  await writeFile(target, expected);
  process.stdout.write('schema: wrote packages/cli/schema/config.schema.json\n');
}
