/**
 * The CLI end to end through `run`, against real files in a temporary directory.
 *
 * `fit` is checked against culori's WCAG contrast as an outside oracle: a third
 * implementation, sharing no code with either the solver or the audit.
 *
 * Paid features run against a throwaway keypair made per run and a fixed release date, never
 * the real public key.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { defaultConfig } from '@polykinesis/oklch-solver';
import { wcagContrast } from 'culori';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ratio } from './report.ts';
import { run } from './cli.ts';
import type { KeyContext } from './key.ts';
import { KEY_PRODUCT, signKey } from './key.ts';

let dir = '';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'oklch-solver-cli-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const at = (name: string) => join(dir, name);

const keys = generateKeyPairSync('ed25519');
const CONTEXT: KeyContext = {
  publicKey: keys.publicKey.export({ format: 'jwk' }).x,
  released: '2027-01-15',
};
const KEY = signKey({ v: 1, product: KEY_PRODUCT, exp: '2027-02-28' }, keys.privateKey);
/** Signed by us, but for releases up to the day before this CLI's. */
const OUTDATED = signKey({ v: 1, product: KEY_PRODUCT, exp: '2027-01-14' }, keys.privateKey);

/** A run with the paid key. */
const paid = (args: readonly string[]) => run([...args, '--key', KEY], CONTEXT);
/** A run with no key, against the same public key, so only the missing key differs. */
const free = (args: readonly string[]) => run(args, CONTEXT);

async function writeConfig(name: string, config: unknown): Promise<string> {
  await writeFile(at(name), JSON.stringify(config));
  return at(name);
}

/** Exit code, and that `stream` contains `text`. Avoids asymmetric matchers, which are `any`. */
function expectResult(
  result: { code: number; stdout: string; stderr: string },
  code: number,
  stream: 'stdout' | 'stderr',
  text: string,
): void {
  expect(result.code).toBe(code);
  expect(result[stream]).toContain(text);
}

/** The part of a key that no output should ever contain. */
function signatureOf(key: string): string {
  const [, signature] = key.split('.');
  return signature ?? expect.fail('a key has a signature');
}

/** The text of every file under `root`. */
async function filesUnder(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => readFile(join(entry.parentPath, entry.name), 'utf8')),
  );
}

function jsonOf(
  stdout: string,
  reviver?: (key: string, value: unknown) => unknown,
): Record<string, unknown> {
  const parsed: unknown = JSON.parse(stdout, reviver);
  if (typeof parsed !== 'object' || parsed === null) return expect.fail('not a JSON object');
  return Object.fromEntries(Object.entries(parsed));
}

/**
 * A `jsonOf` reviver that cuts every number to 12 significant digits. Node versions can
 * differ in the last bit of a float: Node 22 prints a `fit` ratio as 2.5427661106082704
 * where Node 24 prints 2.54276611060827. A worked example quotes one of them, so it is
 * compared at this precision, far finer than the two places any ratio is quoted to.
 */
const approx = (_key: string, value: unknown): unknown =>
  typeof value === 'number' ? Number(value.toPrecision(12)) : value;

describe('help and version', () => {
  it('prints help on --help, exit 0, and on no command, exit 2', async () => {
    expectResult(await run(['--help']), 0, 'stdout', 'Exit codes');
    expectResult(await run([]), 2, 'stderr', 'Usage:');
  });

  it('prints the package version', async () => {
    const manifest = jsonOf(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    expect(await run(['--version'])).toEqual({
      code: 0,
      stdout: `${String(manifest['version'])}\n`,
      stderr: '',
    });
  });

  it('rejects an unknown command and an option the command does not take', async () => {
    expect((await run(['frobnicate'])).code).toBe(2);
    const result = await run(['fit', '#000', '--against', '#fff', '--out', 'x']);
    expectResult(result, 2, 'stderr', '--out');
  });
});

/** The help pages, one per command but `help` itself, in the order `help` lists them. */
const PAGES = ['init', 'solve', 'audit', 'pairs', 'check', 'fit'] as const;

/** A help page's source, as the package ships it. */
const page = (topic: string) => readFile(new URL(`../guides/${topic}.md`, import.meta.url), 'utf8');

/** A skill names at least one help page, only pages that exist, and no references/ file. */
function expectHelpPointers(skill: string): void {
  const named = [...skill.matchAll(/oklch-solver help ([a-z][a-z-]*)/g)].map((m) => m[1]);
  expect(named.length).toBeGreaterThan(0);
  for (const name of named) expect(PAGES).toContain(name);
  expect(skill).not.toContain('references/');
}

describe('help pages', () => {
  // The skills reach buyers as one SKILL.md each, so their reference text ships in the CLI and
  // is printed on demand, versioned with the commands it describes.
  it('ships exactly one page per command', async () => {
    const files = await readdir(new URL('../guides/', import.meta.url));
    expect(files.toSorted()).toEqual(PAGES.map((name) => `${name}.md`).toSorted());
  });

  it('lists every page with a summary, exit 0', async () => {
    const result = await run(['help']);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    for (const name of PAGES) expect(result.stdout).toMatch(new RegExp(`^  ${name} +\\S`, 'm'));
  });

  it('lists the pages as JSON, in order', async () => {
    const List = z.object({
      ok: z.literal(true),
      topics: z.array(z.object({ name: z.string(), summary: z.string().min(1) })),
    });
    const listed = List.parse(jsonOf((await run(['help', '--json'])).stdout));
    expect(listed.topics.map((topic) => topic.name)).toEqual([...PAGES]);
  });

  it.each(PAGES)('prints the %s page exactly, by help and by --help', async (name) => {
    const text = await page(name);
    expect(await run(['help', name])).toEqual({ code: 0, stdout: text, stderr: '' });
    expect(await run([name, '--help'])).toEqual({ code: 0, stdout: text, stderr: '' });
    expect(await run([name, '-h'])).toEqual({ code: 0, stdout: text, stderr: '' });
  });

  it('prints a page as JSON', async () => {
    expect(jsonOf((await run(['help', 'check', '--json'])).stdout)).toEqual({
      ok: true,
      topic: 'check',
      text: await page('check'),
    });
  });

  it('gives the page for --help whatever else the command line holds', async () => {
    const result = await run(['check', 'app/globals.css', 'pairs.json', '--fix', '--help']);
    expect(result).toEqual({ code: 0, stdout: await page('check'), stderr: '' });
  });

  it('gives the overview for --help with no page to show', async () => {
    expectResult(await run(['help', '--help']), 0, 'stdout', 'Exit codes');
    expectResult(await run(['--help']), 0, 'stdout', 'oklch-solver help [command]');
  });

  it('exits 2 for a topic that is not a page, path-like or not, naming the pages', async () => {
    for (const topic of ['nope', 'help', 'CHECK', 'check.md', '../package', '../../package.json']) {
      const result = await run(['help', topic]);
      expectResult(result, 2, 'stderr', JSON.stringify(topic));
      expect(result.stderr).toContain(PAGES.join(', '));
      expect(result.stdout).toBe('');
    }
    const json = jsonOf((await run(['help', 'nope', '--json'])).stdout);
    expect(json['ok']).toBe(false);
  });

  it('exits 2 for a second topic or an option help does not take', async () => {
    expect((await run(['help', 'check', 'solve'])).code).toBe(2);
    expectResult(await run(['help', 'check', '--out', 'x']), 2, 'stderr', '--out');
  });

  it('accepts and ignores a key, valid or not, since the paid skill passes it everywhere', async () => {
    const text = await page('check');
    expect(await paid(['help', 'check'])).toEqual({ code: 0, stdout: text, stderr: '' });
    expect((await run(['help', 'check', '--key', 'not-a-key'])).stdout).toBe(text);
  });

  it('never spells out the npx command, which the lite and paid skills run differently', async () => {
    for (const name of PAGES) expect(await page(name)).not.toContain('npx ');
  });

  it("is what the lite skill points at, rather than references/ files it can't ship", async () => {
    const skill = new URL('../../../skills/oklch-solver-lite/SKILL.md', import.meta.url);
    expectHelpPointers(await readFile(skill, 'utf8'));
  });
});

describe('init', () => {
  it('writes the default config with a version-pinned $schema, and never overwrites', async () => {
    const path = at('c.json');
    expect((await run(['init', path])).code).toBe(0);
    const written = jsonOf(await readFile(path, 'utf8'));
    expect(written['$schema']).toMatch(
      /^https:\/\/cdn\.jsdelivr\.net\/npm\/@polykinesis\/oklch-solver-cli@[^/]+\/schema\/config\.schema\.json$/,
    );
    const config = Object.fromEntries(Object.entries(written).filter(([key]) => key !== '$schema'));
    expect(config).toEqual(defaultConfig);

    await writeFile(path, 'hand edited');
    const again = await run(['init', path]);
    expectResult(again, 2, 'stderr', 'never overwrites');
    expect(await readFile(path, 'utf8')).toBe('hand edited');
  });

  const Product = z.object({
    key: z.string(),
    name: z.string(),
    hue: z.number(),
    chroma: z.number(),
    lightness: z.number().optional(),
  });
  const Written = z.object({
    neutral: z.object({ hue: z.number() }),
    products: z.array(Product),
    darkSelector: z.string().optional(),
    tailwind: z.object({ names: z.string(), primary: z.string().optional() }).optional(),
  });
  const writtenConfig = async (path: string) =>
    Written.parse(JSON.parse(await readFile(path, 'utf8')));

  it('reads each --brand exactly as fit reads it, and tints the greys with the first', async () => {
    const path = at('c.json');
    const result = await run([
      'init',
      path,
      '--brand',
      'app=#2563eb',
      '--brand',
      'docs-site=#16a34a',
    ]);
    expect(result.code).toBe(0);
    const config = await writtenConfig(path);
    const before = z
      .object({ before: z.object({ l: z.number(), c: z.number(), h: z.number() }) })
      .parse(
        JSON.parse((await run(['fit', '#2563eb', '--against', '#ffffff', '--json'])).stdout),
      ).before;
    expect(config.products[0]).toEqual({
      key: 'app',
      name: 'App',
      hue: before.h,
      chroma: before.c,
      lightness: before.l,
    });
    expect(config.products[1]?.name).toBe('Docs Site');
    expect(config.neutral.hue).toBe(before.h);
    expect(result.stdout).toContain('Review it, then run:\n\n  oklch-solver solve');
  });

  it('refuses a bad --brand by its index, writing nothing', async () => {
    const path = at('c.json');
    for (const [brand, text] of [
      ['App=#2563eb', 'lowercase letters'],
      ['app=#25', '--brand[0]'],
      ['app', 'key=colour'],
    ] as const) {
      expectResult(await run(['init', path, '--brand', brand]), 2, 'stderr', text);
    }
    expectResult(
      await run(['init', path, '--brand', 'app=#2563eb', '--brand', 'app=#000000']),
      2,
      'stderr',
      '--brand[0] already uses app',
    );
    await expect(readFile(path, 'utf8')).rejects.toThrow();
  });

  it('detects shadcn, Tailwind 4 and dark mode by class, and prints the paid command without the key', async () => {
    await mkdir(at('app'));
    await writeFile(at('package.json'), JSON.stringify({ devDependencies: { tailwindcss: '^4' } }));
    await writeFile(
      at('components.json'),
      JSON.stringify({ tailwind: { css: 'app/globals.css' } }),
    );
    await writeFile(
      at('app/globals.css'),
      '@import "tailwindcss";\n@custom-variant dark (&:is(.dark *));\n:root { --background: oklch(1 0 0); }\n',
    );
    const path = at('oklch-solver.json');
    const result = await paid(['init', path, '--brand', 'app=#2563eb', '--detect']);
    expect(result.code).toBe(0);
    const config = await writtenConfig(path);
    expect(config.darkSelector).toBe('.dark');
    expect(config.tailwind).toEqual({ names: 'shadcn', primary: 'app' });
    expect(result.stdout).toContain(
      `oklch-solver solve ${path} --mode both --format css,tailwind --out tokens --key <key>`,
    );
    expect(result.stdout).toContain('shadcn/ui (components.json)');
    expect(result.stdout).not.toContain(KEY);
  });

  it('says Tailwind 3 cannot take the Tailwind output, and gives the free command without a key', async () => {
    await mkdir(at('src'));
    await writeFile(
      at('package.json'),
      JSON.stringify({ dependencies: { tailwindcss: '~3.4.1' } }),
    );
    await writeFile(at('src/index.css'), '@tailwind base;\n:root { --bg: #fff; }\n');
    const path = at('oklch-solver.json');
    const result = await free(['init', path, '--detect']);
    expect(result.code).toBe(0);
    const config = await writtenConfig(path);
    expect(config.darkSelector).toBeUndefined();
    expect(config.tailwind).toBeUndefined();
    expect(result.stdout).toContain('Tailwind 3 cannot use tokens.tailwind.css');
    expect(result.stdout).toContain(`  oklch-solver solve ${path} --out tokens\n`);
  });

  it('detects nothing in an empty project, and notes a file it cannot parse', async () => {
    const path = at('oklch-solver.json');
    expect((await run(['init', path, '--detect'])).stdout).toContain('Detected nothing');
    await writeFile(at('components.json'), '{ not json');
    const again = await run(['init', at('second.json'), '--detect']);
    expect(again.code).toBe(0);
    expect(again.stdout).toContain('components.json is not a JSON object');
  });

  it('leaves tailwind unset for shadcn on Tailwind 3, so the stylesheet audit can pass', async () => {
    await mkdir(at('app'));
    await writeFile(
      at('package.json'),
      JSON.stringify({ devDependencies: { tailwindcss: '^3.4.1' } }),
    );
    await writeFile(
      at('components.json'),
      JSON.stringify({ tailwind: { css: 'app/globals.css' } }),
    );
    await writeFile(at('app/globals.css'), '@tailwind base;\n:root { --background: 0 0% 100%; }\n');
    const path = at('oklch-solver.json');
    const result = await free(['init', path, '--detect']);
    expect(result.code).toBe(0);
    expect((await writtenConfig(path)).tailwind).toBeUndefined();
    expect(result.stdout).toContain('shadcn/ui (components.json)');
    expect(result.stdout).not.toContain("Set tailwind to shadcn's names");
    expect(result.stdout).toContain('Tailwind 3 cannot use tokens.tailwind.css');
    expect(result.stdout).not.toContain('paid');

    expect((await free(['solve', path, '--out', at('tokens')])).code).toBe(0);
    await writeFile(at('app/globals.css'), '@import "../tokens/tokens.css";\n@tailwind base;\n');
    const audited = await run([
      'audit',
      at('tokens/tokens.css'),
      path,
      '--stylesheet',
      at('app/globals.css'),
    ]);
    expect(audited.stdout).not.toContain('tokens.tailwind.css');
    expect(audited.code).toBe(0);
  });

  it('leaves tailwind unset for shadcn when no Tailwind version is found, and says so', async () => {
    await writeFile(
      at('components.json'),
      JSON.stringify({ tailwind: { css: 'app/globals.css' } }),
    );
    const path = at('oklch-solver.json');
    const result = await free(['init', path, '--detect']);
    expect(result.code).toBe(0);
    expect((await writtenConfig(path)).tailwind).toBeUndefined();
    expect(result.stdout).toContain('No Tailwind version found, so tailwind is left unset');
  });

  it('gives the directory it detected from in JSON', async () => {
    const result = await free(['init', at('c.json'), '--detect', '--json']);
    expect(result.code).toBe(0);
    const detected = jsonOf(result.stdout)['detected'];
    expect(detected).toMatchObject({ root: relative(process.cwd(), dir) });
  });

  it('keeps the default grey hue for a grey brand, which has none', async () => {
    const path = at('c.json');
    const result = await run(['init', path, '--brand', 'app=#808080']);
    expect(result.code).toBe(0);
    expect((await writtenConfig(path)).neutral.hue).toBe(defaultConfig.neutral.hue);
    expect(result.stdout).toContain(
      `App is grey, with no hue to tint the greys: they keep the default, ${String(defaultConfig.neutral.hue)}.`,
    );
  });

  it('quotes a config path the shell would split in the command it prints', async () => {
    const path = at("my team's config.json");
    const result = await run(['init', path]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      `  oklch-solver solve '${path.replaceAll("'", "'\\''")}' --out tokens\n`,
    );
  });

  it('gives an outdated key the free command rather than refusing', async () => {
    const result = await run(['init', at('c.json'), '--detect', '--key', OUTDATED], CONTEXT);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('--out tokens\n');
    expect(result.stdout).not.toContain('--key');
  });
});

describe('solve', () => {
  it('writes every requested format and reports 46 of 46 in both modes', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    const out = at('out');
    const result = await paid([
      'solve',
      config,
      '--mode',
      'both',
      '--format',
      'tailwind',
      '--format',
      'dtcg',
      '--out',
      out,
    ]);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/## light: 46 of 46[\s\S]*## dark: 46 of 46/);
    expect((await readdir(out)).sort()).toEqual([
      'dark.tokens.json',
      'light.tokens.json',
      'tokens.css',
      'tokens.tailwind.css',
    ]);
  });

  it('writes shadcn names under .dark when the config asks for both', async () => {
    const config = await writeConfig('c.json', {
      ...defaultConfig,
      darkSelector: '.dark',
      tailwind: { names: 'shadcn', primary: 'east' },
    });
    const out = at('out');
    const result = await paid([
      'solve',
      config,
      '--mode',
      'both',
      '--format',
      'tailwind',
      '--out',
      out,
    ]);
    expect(result.code).toBe(0);
    const tailwind = await readFile(join(out, 'tokens.tailwind.css'), 'utf8');
    expect(tailwind).toContain('\n.dark {\n  --background: var(--surface-0);');
    expect(tailwind).toContain('  --primary: var(--accent-east);');
    expect(tailwind).toContain('  --color-primary-foreground: var(--primary-foreground);');
    expect(await readFile(join(out, 'tokens.css'), 'utf8')).toContain('\n.dark {\n');
  });

  it('refuses clashing Tailwind names with exit 2, and writes nothing', async () => {
    const config = await writeConfig('c.json', {
      ...defaultConfig,
      semantics: [{ key: 'fg', label: 'Fg', hue: 10, chroma: 0.1 }],
    });
    const result = await paid(['solve', config, '--format', 'tailwind', '--out', at('out')]);
    expectResult(result, 2, 'stderr', `${config}: semantics[0].key: got "fg"`);
    expect(result.stderr).toContain('would bind --color-fg');
    await expect(readdir(at('out'))).rejects.toThrow(/ENOENT/);
    // The same config is fine for tokens.css alone.
    expect((await free(['solve', config, '--out', at('css')])).code).toBe(0);
  });

  it('reports without writing when there is no --out', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    const result = await run(['solve', config]);
    expectResult(result, 0, 'stdout', 'Nothing written');
  });

  it('writes nothing and exits 1 when a constraint is unmet', async () => {
    // A dark page at L 0.95 leaves no room for light text above it.
    const config = await writeConfig('c.json', {
      ...defaultConfig,
      neutral: { ...defaultConfig.neutral, depth: 0.95 },
    });
    const out = at('out');
    const result = await paid(['solve', config, '--mode', 'dark', '--out', out]);
    expect(result.code).toBe(1);
    expect(result.stdout).toMatch(/No files written: \d+ constraints unmet/);
    await expect(readdir(out)).rejects.toThrow(/ENOENT/);
  });

  it('exits 2 with a path and hint for a bad config', async () => {
    const config = await writeConfig('c.json', {
      ...defaultConfig,
      neutral: { ...defaultConfig.neutral, chroma: 12 },
    });
    const result = await run(['solve', config]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`${config}: neutral.chroma: got 12`);
    expect(result.stderr).toContain('hint: Chroma is real OKLCH chroma, not thousandths');
  });

  it('exits 2, not 3, when --out is an existing file', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    await writeFile(at('afile'), 'x');
    const result = await run(['solve', config, '--out', at('afile')]);
    expectResult(result, 2, 'stderr', 'a file, not a directory');
  });

  it('exits 2 for a file that is not there or not JSON', async () => {
    expect((await run(['solve', at('missing.json')])).stderr).toContain(
      'There is no file at that path',
    );
    await writeFile(at('broken.json'), '{ nope');
    expect((await run(['solve', at('broken.json')])).stderr).toContain('expected a JSON object');
  });

  it('gives JSON errors on stdout with --json', async () => {
    const result = await run(['solve', at('missing.json'), '--json']);
    expect(result.code).toBe(2);
    expect(jsonOf(result.stdout)).toMatchObject({ ok: false });
  });
});

describe('pairs', () => {
  const SHADCN_CSS = `:root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);
  --muted: oklch(0.97 0 0);
  --muted-foreground: oklch(0.556 0 0);
  --border: oklch(0.922 0 0);
  --chart-1: oklch(0.646 0.222 41.116);
  --chart-2: oklch(0.6 0.118 184.704);
}
.dark {
  --background: oklch(0.145 0 0);
  --foreground: oklch(0.985 0 0);
}
`;

  it('drafts pairs.json beside the stylesheet, then check grades it', async () => {
    await mkdir(at('app'));
    await writeFile(at('app/globals.css'), SHADCN_CSS);
    const result = await run(['pairs', at('app/globals.css')]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('- Muted text on muted: --muted-foreground on --muted, text');
    expect(result.stdout).toContain('- --border: Card edges and dividers');
    expect(result.stdout).toContain('Not classified: --chart-1..2.');
    expect(result.stdout).toContain(
      `oklch-solver check ${at('app/globals.css')} ${at('app/pairs.json')}`,
    );
    const drafted: unknown = JSON.parse(await readFile(at('app/pairs.json'), 'utf8'));
    expect(drafted).toMatchObject({
      themes: [
        { name: 'light', selector: ':root' },
        { name: 'dark', selector: '.dark' },
      ],
      ignore: [{ property: '--border' }],
    });
    const checked = await run(['check', at('app/globals.css'), at('app/pairs.json')]);
    expect(checked.code).toBe(1);
    expect(checked.stdout).toContain('- Muted text on muted: 4.33:1, needs 4.50:1');
  });

  it('never overwrites a pairs file, and writes to --out instead when told', async () => {
    await writeFile(at('globals.css'), SHADCN_CSS);
    await writeFile(at('pairs.json'), '{}');
    expectResult(await run(['pairs', at('globals.css')]), 2, 'stderr', 'never overwrites');
    expect(await readFile(at('pairs.json'), 'utf8')).toBe('{}');
    const result = await run(['pairs', at('globals.css'), '--out', at('draft.json'), '--json']);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: true,
      file: at('draft.json'),
      unclassified: ['--chart-1', '--chart-2'],
    });
  });

  it('refuses a stylesheet it can draft nothing from, writing nothing', async () => {
    await writeFile(at('plain.css'), ':root { --brand: #2563eb; --ink: #111; }');
    expectResult(await run(['pairs', at('plain.css')]), 2, 'stderr', 'Write pairs.json by hand');
    await expect(readFile(at('pairs.json'), 'utf8')).rejects.toThrow();
  });
});

describe('check', () => {
  const css = ':root { --bg: #f6f8fa; --link: #2f7cf6; }\n';
  const pairs = {
    themes: [{ name: 'light', selector: ':root' }],
    pairs: [{ label: 'Link', foreground: '--link', background: '--bg', kind: 'text' }],
  };
  async function inputs(): Promise<{ css: string; pairs: string }> {
    await writeFile(at('styles.css'), css);
    return { css: at('styles.css'), pairs: await writeConfig('pairs.json', pairs) };
  }

  it('grades for free, exit 1 on a failing pair, and ignores a key', async () => {
    const files = await inputs();
    const result = await free(['check', files.css, files.pairs]);
    expectResult(result, 1, 'stdout', '| Link | --link #2f7cf6 | --bg #f6f8fa | 4.50:1 | 3.69:1 |');
    const keyed = await run(['check', files.css, files.pairs, '--key', OUTDATED], CONTEXT);
    expect(keyed.code).toBe(1);
  });

  it('refuses --fix without a key, naming it', async () => {
    const files = await inputs();
    const result = await free(['check', files.css, files.pairs, '--fix']);
    expectResult(result, 4, 'stderr', '--fix: got check --fix without --key');
  });

  it('writes a repaired copy with --fix and a key, and leaves the source alone', async () => {
    const files = await inputs();
    const result = await paid(['check', files.css, files.pairs, '--fix']);
    expectResult(result, 0, 'stdout', '## Repaired 1 value');
    expect(await readFile(files.css, 'utf8')).toBe(css);
    expect((await free(['check', at('styles.fixed.css'), files.pairs])).code).toBe(0);
  });

  it('refuses --out without --fix, and a missing argument', async () => {
    const files = await inputs();
    const out = await free(['check', files.css, files.pairs, '--out', at('x.css')]);
    expectResult(out, 2, 'stderr', '--out: got without --fix');
    expectResult(await free(['check', files.css]), 2, 'stderr', '<pairs.json>');
  });

  it('is in --help', async () => {
    expectResult(await run(['--help']), 0, 'stdout', 'oklch-solver check <file.css> <pairs.json>');
  });
});

describe('audit --stylesheet', () => {
  /** A shadcn project's solve: tokens/ beside app/, as the paid skill writes it. */
  async function solvedShadcn(): Promise<string> {
    const config = await writeConfig('oklch-solver.json', {
      ...defaultConfig,
      darkSelector: '.dark',
      tailwind: { names: 'shadcn', primary: 'north' },
    });
    const solved = await paid([
      'solve',
      config,
      '--mode',
      'both',
      '--format',
      'css,tailwind',
      '--out',
      at('tokens'),
    ]);
    expect(solved.code).toBe(0);
    await mkdir(at('app'));
    return config;
  }
  const audit = (config: string) =>
    run(['audit', at('tokens/tokens.css'), config, '--stylesheet', at('app/globals.css')]);
  const IMPORTS = `@import "tailwindcss";
@import "../tokens/tokens.css";
@import "../tokens/tokens.tailwind.css";
`;

  it("fails on shadcn's colours left in, naming each line and block", async () => {
    const config = await solvedShadcn();
    await writeFile(
      at('app/globals.css'),
      `${IMPORTS}
@theme inline {
  --color-primary: var(--primary);
}
:root {
  --radius: 0.625rem;
  --primary: oklch(0.205 0 0);
}
`,
    );
    const result = await audit(config);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain(
      `- ${at('app/globals.css')} line 6, @theme inline: declares --color-primary, which tokens.tailwind.css declares.`,
    );
    expect(result.stdout).toContain(
      `line 10, :root: declares --primary, which tokens.tailwind.css`,
    );
    expect(result.stdout).not.toContain('--radius');
  });

  it('passes a stylesheet that imports both in order and keeps only its own properties', async () => {
    const config = await solvedShadcn();
    await writeFile(at('app/globals.css'), `${IMPORTS}\n:root { --radius: 0.625rem; }\n`);
    const result = await audit(config);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Imports the solved files in order');
  });

  it("keeps a CSS-only project's own Tailwind bindings, and flags them once it imports the file", async () => {
    const config = await writeConfig('c.json', defaultConfig);
    expect((await free(['solve', config, '--out', at('tokens')])).code).toBe(0);
    await mkdir(at('app'));
    const own = '@theme inline {\n  --color-surface-0: var(--surface-0);\n}\n';
    await writeFile(
      at('app/globals.css'),
      `@import "tailwindcss";\n@import "../tokens/tokens.css";\n${own}`,
    );
    const cssOnly = await audit(config);
    expect(cssOnly.stdout).not.toContain('--color-surface-0');
    expect(cssOnly.code).toBe(0);
    // The same binding beside tokens.tailwind.css is a leftover: that file declares it.
    await writeFile(at('app/globals.css'), `${IMPORTS}${own}`);
    expectResult(
      await audit(config),
      1,
      'stdout',
      'declares --color-surface-0, which tokens.tailwind.css declares',
    );
  });

  it('fails a missing import and imports out of order', async () => {
    const config = await solvedShadcn();
    await writeFile(
      at('app/globals.css'),
      '@import "tailwindcss";\n@import "../tokens/tokens.css";\n',
    );
    expectResult(await audit(config), 1, 'stdout', 'does not import tokens.tailwind.css');
    await writeFile(
      at('app/globals.css'),
      '@import "tailwindcss";\n@import "../tokens/tokens.tailwind.css";\n@import "../tokens/tokens.css";\n',
    );
    expectResult(await audit(config), 1, 'stdout', 'imports tokens.tailwind.css before');
  });
});

describe('audit', () => {
  async function solved(): Promise<{ css: string; config: string }> {
    const config = await writeConfig('c.json', defaultConfig);
    await paid(['solve', config, '--mode', 'both', '--out', at('out')]);
    return { css: at('out/tokens.css'), config };
  }

  it('passes on what solve wrote', async () => {
    const { css, config } = await solved();
    const result = await run(['audit', css, config]);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/## light: 46 of 46[\s\S]*## dark: 46 of 46/);
  });

  it('fails a value edited by hand, and says which', async () => {
    const { css, config } = await solved();
    const text = await readFile(css, 'utf8');
    await writeFile(
      css,
      text.replace(/--text-muted: oklch\([^)]*\)/, '--text-muted: oklch(0.9 0.012 265)'),
    );
    const result = await run(['audit', css, config]);
    expect(result.code).toBe(1);
    expect(result.stdout).toMatch(/### Unmet\n\n- text-muted on surface-0: /);
  });

  it('exits 2 on a file with neither block', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    await writeFile(at('x.css'), 'body { color: red; }');
    expect((await run(['audit', at('x.css'), config])).code).toBe(2);
  });

  it('exits 2 when a block under another selector declares custom properties', async () => {
    // A rescoped light block would otherwise leave the light theme unaudited at exit 0.
    const { css, config } = await solved();
    const text = await readFile(css, 'utf8');
    await writeFile(css, text.replace(/^:root \{/m, ':root, [data-theme="light"] {'));
    const result = await run(['audit', css, config]);
    expectResult(result, 2, 'stderr', '`:root, [data-theme="light"]` block');
    expect(result.stderr).toContain('hint: audit reads the blocks solve wrote');
  });

  it('ignores a block that declares no custom properties', async () => {
    const { css, config } = await solved();
    await writeFile(css, `${await readFile(css, 'utf8')}\nbody { color: red; }\n`);
    expect((await run(['audit', css, config])).code).toBe(0);
  });

  it('solves and audits under .dark when the config names it', async () => {
    const config = await writeConfig('c.json', { ...defaultConfig, darkSelector: '.dark' });
    await paid(['solve', config, '--mode', 'both', '--out', at('out')]);
    const text = await readFile(at('out/tokens.css'), 'utf8');
    expect(text).toContain('\n.dark {\n');
    expect(text).not.toContain('data-theme');
    const result = await run(['audit', at('out/tokens.css'), config]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('## dark: 46 of 46');
  });

  it('refuses the other dark selector, naming the config line that fixes it', async () => {
    // Written with the default selector, audited against a config that says .dark: the
    // dark theme must not pass unread.
    const { css } = await solved();
    const dotDark = await writeConfig('d.json', { ...defaultConfig, darkSelector: '.dark' });
    const result = await run(['audit', css, dotDark]);
    expectResult(result, 2, 'stderr', 'custom properties only under :root and .dark');
    expect(result.stderr).toContain(
      'hint: The config\'s darkSelector is .dark, but this file\'s dark block is [data-theme="dark"]. Set "darkSelector": "[data-theme=\\"dark\\"]" in the config, or solve again.',
    );
  });

  it('accepts the unquoted data-theme spelling as the same selector', async () => {
    const { css, config } = await solved();
    const text = await readFile(css, 'utf8');
    await writeFile(css, text.replace('[data-theme="dark"] {', '[data-theme=dark] {'));
    expect((await run(['audit', css, config])).code).toBe(0);
  });
});

/** Body of the `index`th fenced block in `markdown` whose info string is exactly `info`. */
function fenced(markdown: string, info: string, index = 0): string {
  const blocks: { info: string; body: string[] }[] = [];
  let open: { info: string; body: string[] } | undefined;
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('```')) {
      open?.body.push(line);
    } else if (open === undefined) {
      open = { info: line.slice(3).trim(), body: [] };
    } else {
      blocks.push(open);
      open = undefined;
    }
  }
  const block = blocks.filter((b) => b.info === info)[index];
  if (block === undefined) return expect.fail(`no "${info}" block ${String(index)}`);
  return `${block.body.join('\n')}\n`;
}

describe("the solve page's worked example", () => {
  // guides/solve.md quotes the CLI's output. If the CLI changes, the page must change with it,
  // or both skills teach a lie. The lite skill's Agensi listing quotes the same report.
  it('prints exactly the report the page shows', async () => {
    const markdown = await page('solve');
    const config = await writeConfig(
      'oklch-solver.json',
      JSON.parse(fenced(markdown, 'json example-config')),
    );
    const out = at('tokens');
    const result = await run(['solve', config, '--out', out]);
    expect(result.code).toBe(0);
    expect(result.stdout.replaceAll(out, 'tokens')).toBe(fenced(markdown, 'text example-solve'));
  });

  it('shows the config init --brand writes', async () => {
    const markdown = await page('solve');
    const path = at('oklch-solver.json');
    expect((await run(['init', path, '--brand', 'app=#2563eb'])).code).toBe(0);
    const written: unknown = JSON.parse(await readFile(path, 'utf8'));
    expect(written).toEqual(JSON.parse(fenced(markdown, 'json example-config')));
  });

  it('quotes the fit reading it takes the hue and chroma from', async () => {
    const markdown = await page('solve');
    const quoted = fenced(markdown, 'json example-fit')
      .trim()
      .replace(/^"before": /, '');
    const result = await run(['fit', '#2563eb', '--against', '#ffffff', '--json']);
    expect(jsonOf(result.stdout, approx)['before']).toEqual(JSON.parse(quoted, approx));
  });
});

describe("the fit page's reading", () => {
  it('prints exactly the JSON the page shows, exit 1', async () => {
    const result = await run(['fit', '#60a5fa', '--against', '#ffffff', '--json']);
    expect(result.code).toBe(1);
    const shown = jsonOf(fenced(await page('fit'), 'json example-read'), approx);
    expect(jsonOf(result.stdout, approx)).toEqual(shown);
  });
});

describe("the check page's worked example", () => {
  // guides/check.md quotes check's output for the stylesheet and pairs file it shows. If either
  // the CLI or the page changes alone, this fails, so neither skill can teach an agent a report
  // the CLI does not print.
  it('prints exactly the report the page shows', async () => {
    const markdown = await page('check');
    await mkdir(at('app'), { recursive: true });
    const css = at('app/globals.css');
    await writeFile(css, fenced(markdown, 'css example-check'));
    await writeFile(at('pairs.json'), fenced(markdown, 'json example-pairs'));
    const result = await run(['check', css, at('pairs.json')]);
    expect(result.code).toBe(1);
    expect(result.stdout.replaceAll(css, 'app/globals.css')).toBe(
      fenced(markdown, 'text example-check'),
    );
  });
});

// The paid skill lives in a private repository, whose CI sets this to its SKILL.md (absolute,
// or relative to where vitest runs). Unset, the suite is skipped; set to a file that cannot be
// read, every test in it fails rather than skipping quietly. Only tests read it: the CLI reads
// no environment variables.
const paidSkill = process.env['OKLCH_SOLVER_PAID_SKILL'];

describe.skipIf(paidSkill === undefined)("the paid skill's worked examples", () => {
  // The paid skill shows real output for each workflow, in fenced blocks whose info string
  // names the example (`text example-solve`). If the CLI changes, the examples must change
  // with it. The paid skill's Agensi listing quotes the same runs.
  const skill = paidSkill ?? '';

  /** Every non-blank line of `excerpt` is a line of `output`, in the same order. */
  function expectExcerpt(output: string, excerpt: string): void {
    const lines = output.split('\n');
    let from = 0;
    for (const line of excerpt.split('\n')) {
      if (line.trim() === '') continue;
      const found = lines.indexOf(line, from);
      if (found === -1) expect.fail(`not in the output, or out of order: ${line}`);
      from = found + 1;
    }
  }

  /** The Workflow 1 config: what `init` writes, with the example's changes and `extra`. */
  function exampleConfig(markdown: string, extra: Record<string, unknown> = {}): Promise<string> {
    const changes = jsonOf(fenced(markdown, 'json example-config'));
    return writeConfig('oklch-solver.json', { ...defaultConfig, ...changes, ...extra });
  }

  it('points at help pages that exist, and at no references/ file', async () => {
    expectHelpPointers(await readFile(skill, 'utf8'));
  });

  it('Workflow 1: reads the brand colour, then solves both themes', async () => {
    const markdown = await readFile(skill, 'utf8');
    const Changes = z.object({
      products: z.tuple([z.object({ hue: z.number(), chroma: z.number(), lightness: z.number() })]),
    });
    const [product] = Changes.parse(jsonOf(fenced(markdown, 'json example-config'))).products;
    const read = await paid(['fit', '#2563eb', '--against', '#ffffff', '--json']);
    expect(jsonOf(read.stdout)).toMatchObject({
      before: { h: product.hue, c: product.chroma, l: product.lightness },
    });

    const config = await exampleConfig(markdown);
    const out = at('tokens');
    const args = ['solve', config, '--mode', 'both', '--format', 'css,tailwind', '--out', out];
    const result = await paid(args);
    expect(result.code).toBe(0);
    expectExcerpt(result.stdout.replaceAll(out, 'tokens'), fenced(markdown, 'text example-solve'));
  });

  it('shadcn/ui: the preset solves, and its file says what to delete', async () => {
    const markdown = await readFile(skill, 'utf8');
    const config = await exampleConfig(markdown, jsonOf(fenced(markdown, 'json example-shadcn')));
    const out = at('tokens');
    const args = ['solve', config, '--mode', 'both', '--format', 'css,tailwind', '--out', out];
    expect((await paid(args)).code).toBe(0);
    const tailwind = await readFile(join(out, 'tokens.tailwind.css'), 'utf8');
    expect(tailwind).toContain('delete the colour variables in its');
    expect(tailwind.match(/--primary: var\(--accent-app\);/g)).toHaveLength(2);
    expect(await readFile(join(out, 'tokens.css'), 'utf8')).toContain('.dark {');
  });

  it('Workflow 2: fits one colour against a background', async () => {
    const markdown = await readFile(skill, 'utf8');
    const example = jsonOf(fenced(markdown, 'json example-fit'), approx);
    const { given, against } = z.object({ given: z.string(), against: z.string() }).parse(example);
    const result = await paid(['fit', given, '--against', against, '--json']);
    expect(result.code).toBe(0);
    expect(jsonOf(result.stdout, approx)).toMatchObject(example);
  });

  it('Workflow 3: audits a file with an accent replaced by a hex in both themes', async () => {
    const markdown = await readFile(skill, 'utf8');
    const config = await exampleConfig(markdown);
    const out = at('tokens');
    expect(
      (await paid(['solve', config, '--mode', 'both', '--format', 'css', '--out', out])).code,
    ).toBe(0);
    const css = join(out, 'tokens.css');
    const solved = await readFile(css, 'utf8');
    const edited = solved.replaceAll(/--accent-app: oklch\([^)]*\)/g, '--accent-app: #2563eb');
    expect(edited).not.toBe(solved);
    await writeFile(css, edited);
    const result = await paid(['audit', css, config]);
    expect(result.code).toBe(1);
    expectExcerpt(result.stdout, fenced(markdown, 'text example-audit'));
  });

  it('Workflow 5: checks a shadcn theme, then repairs it into a copy', async () => {
    // The stylesheet is the check page's example, which is public; the pairs are the paid
    // skill's own.
    const markdown = await readFile(skill, 'utf8');
    const stylesheet = fenced(await page('check'), 'css example-check');
    await mkdir(at('app'), { recursive: true });
    const css = at('app/globals.css');
    await writeFile(css, stylesheet);
    await writeFile(at('pairs.json'), fenced(markdown, 'json example-pairs'));
    const path = (text: string) => text.replaceAll(at('app/'), 'app/');

    const checked = await paid(['check', css, at('pairs.json')]);
    expect(checked.code).toBe(1);
    expectExcerpt(path(checked.stdout), fenced(markdown, 'text example-check'));

    const fixed = await paid(['check', css, at('pairs.json'), '--fix']);
    expect(fixed.code).toBe(0);
    expectExcerpt(path(fixed.stdout), fenced(markdown, 'text example-fix'));
    expect(await readFile(css, 'utf8')).toBe(stylesheet);
  });

  it('Workflow 4: a too-light dark page fails only dark, and nothing is written', async () => {
    const markdown = await readFile(skill, 'utf8');
    const config = await exampleConfig(markdown, jsonOf(fenced(markdown, 'json example-depth')));
    const out = at('tokens');
    const result = await paid(['solve', config, '--mode', 'both', '--format', 'css', '--out', out]);
    expect(result.code).toBe(1);
    expectExcerpt(result.stdout, fenced(markdown, 'text example-unmet'));
    expect(await readdir(dir)).not.toContain('tokens');
  });
});

describe('fit', () => {
  const FitJson = z.object({
    ok: z.boolean(),
    required: z.number(),
    before: z.object({ css: z.string(), ratio: z.number(), ratioText: z.string() }),
    after: z.object({ css: z.string(), ratio: z.number(), ratioText: z.string() }),
    movedBy: z.number(),
    result: z.object({
      kind: z.string(),
      lightnessBound: z.number().optional(),
      alternative: z
        .object({ css: z.string(), achieved: z.number(), achievedText: z.string() })
        .optional(),
    }),
  });

  async function fit(...args: string[]): Promise<{ code: number; body: z.infer<typeof FitJson> }> {
    const result = await paid(['fit', ...args, '--json']);
    return { code: result.code, body: FitJson.parse(JSON.parse(result.stdout)) };
  }

  it('leaves a passing colour alone', async () => {
    const { code, body } = await fit('#2563eb', '--against', '#ffffff');
    expect(code).toBe(0);
    expect(body.result.kind).toBe('unchanged');
  });

  // An agent quotes these strings rather than rounding the raw ratio: 4.4989 must reach the
  // user as 4.49:1, the way the report prints it, never as a passing 4.50:1.
  it('gives each ratio as floored text beside the number', async () => {
    const { body } = await fit('#2563eb', '--against', '#ffffff', '--ratio', '7');
    expect(body.before.ratioText).toBe(ratio(body.before.ratio));
    expect(body.after.ratioText).toBe(ratio(body.after.ratio));
    const reading = await free(['fit', '#0b75e3', '--against', '#ffffff', '--json']);
    const before = z
      .object({ before: z.object({ ratio: z.number(), ratioText: z.string() }) })
      .parse(JSON.parse(reading.stdout)).before;
    expect(before.ratio).toBeCloseTo(4.4989, 4);
    expect(before.ratioText).toBe('4.49:1');
  });

  it('gives the other direction its floored text too', async () => {
    const { code, body } = await fit('#cccccc', '--against', '#777777', '--mode', 'dark');
    expect(code).toBe(1);
    const alternative = body.result.alternative;
    if (alternative === undefined) return expect.fail('no alternative');
    expect(alternative.achievedText).toBe(ratio(alternative.achieved));
  });

  it('moves a failing colour until it passes', async () => {
    const { code, body } = await fit('#2563eb', '--against', '#ffffff', '--ratio', '7');
    expect(code).toBe(0);
    expect(body.result.kind).toBe('moved');
    expect(wcagContrast(body.after.css, '#ffffff')).toBeGreaterThanOrEqual(7);
  });

  it('keeps a colour that clears the ratio but can gain no headroom, exit 0', async () => {
    // White against this blue is 5.16:1. The solver's range stops at L 0.99, which is
    // worse, so the input is handed back rather than something below it.
    const { code, body } = await fit('#ffffff', '--against', '#2563eb', '--ratio', '5.11');
    expect(code).toBe(0);
    expect(body.result.kind).toBe('held');
    expect(body.after.css).toBe('oklch(1 0 0)');
    expect(body.after.ratio).toBe(body.before.ratio);
  });

  it('moves to the bound when it clears the ratio but not the target, exit 0', async () => {
    const { code, body } = await fit('#555555', '--against', '#757575');
    expect(code).toBe(0);
    expect(body.result.kind).toBe('held');
    expect(body.movedBy).not.toBe(0);
    expect(body.after.ratio).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(body.after.css, '#757575')).toBeGreaterThanOrEqual(4.5 * (1 - 1e-5));
  });

  it('rejects --ratio 21, which the audit cannot grade, and holds just below it', async () => {
    const rejected = await run(['fit', '#000000', '--against', '#ffffff', '--ratio', '21']);
    expectResult(rejected, 2, 'stderr', 'below 21');
    const { code, body } = await fit('#000000', '--against', '#ffffff', '--ratio', '20.99');
    expect(code).toBe(0);
    expect(body.result.kind).toBe('held');
  });

  it('reports the input as best when the bound is worse than it, exit 1', async () => {
    const { code, body } = await fit('#ffffff', '--against', '#555555', '--ratio', '7.5');
    expect(code).toBe(1);
    expect(body.result.kind).toBe('clamped');
    expect(body.after.css).toBe('oklch(1 0 0)');
  });

  it('exits 1 with the bound when no lightness reaches the ratio', async () => {
    const { code, body } = await fit('#ff0000', '--against', '#777777', '--ratio', '7');
    expect(code).toBe(1);
    expect(body.result).toMatchObject({ kind: 'clamped' });
    expect(body.result.lightnessBound).toBeDefined();
  });

  it('suggests the other direction when only that one works', async () => {
    const result = await paid([
      'fit',
      '#cccccc',
      '--against',
      '#777777',
      '--ratio',
      '4.5',
      '--mode',
      'dark',
    ]);
    expect(result.code).toBe(1);
    expect(result.stdout).toMatch(
      /Going darker reaches [\d.]+:1 at oklch\([^)]*\)\. Pass --mode light/,
    );
  });

  it('suggests the other direction when it only clears the ratio without headroom', async () => {
    // Lighter from #cccccc cannot reach 4.5 on this grey. Darker reaches 4.5 but not the
    // 4.6 target, which is `held`, exit 0, and still the right advice.
    const clamped = await paid(['fit', '#cccccc', '--against', '#757575']);
    expect(clamped.code).toBe(1);
    expect(clamped.stdout).toMatch(
      /Going darker reaches [\d.]+:1 at oklch\([^)]*\)\. Pass --mode light/,
    );
    const { code, body } = await fit('#cccccc', '--against', '#757575', '--mode', 'light');
    expect(code).toBe(0);
    expect(body.result.kind).toBe('held');
  });

  it('refuses a background outside sRGB rather than grading against it', async () => {
    const result = await run(['fit', '#2563eb', '--against', 'oklch(0.5 0.4 254)']);
    expectResult(result, 2, 'stderr', 'fit never moves a background');
  });

  it('agrees with an independent contrast implementation on every verdict', async () => {
    const byte = fc.integer({ min: 0, max: 255 });
    const hex = fc
      .tuple(byte, byte, byte)
      .map((rgb) => `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`);
    await fc.assert(
      fc.asyncProperty(
        hex,
        hex,
        fc.double({ min: 1.5, max: 7, noNaN: true }),
        async (fg, bg, ratio) => {
          const { code, body } = await fit(fg, '--against', bg, '--ratio', String(ratio));
          const oracle = wcagContrast(body.after.css, bg);
          expect(body.after.ratio).toBeGreaterThanOrEqual(body.before.ratio);
          // Relative tolerance: the three implementations differ in their constants'
          // last digits, and the ratio amplifies that near black (see oklch.test.ts).
          if (code === 0) {
            expect(oracle).toBeGreaterThanOrEqual(ratio * (1 - 1e-5));
            expect(['unchanged', 'moved', 'held']).toContain(body.result.kind);
          } else {
            expect(code).toBe(1);
            expect(body.result.kind).toBe('clamped');
            expect(oracle).toBeLessThan(ratio * (1 + 1e-5));
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('the key', () => {
  it('solves the light theme by default, with no key', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    const result = await free(['solve', config]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('## light: 46 of 46');
    expect(result.stdout).not.toContain('## dark');
  });

  it('refuses a dark theme without a key, exit 4, and writes nothing', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    const out = at('out');
    for (const mode of ['dark', 'both']) {
      const result = await free(['solve', config, '--mode', mode, '--out', out]);
      expectResult(result, 4, 'stderr', `--mode: got "${mode}" without --key`);
      expect(result.stderr).toContain('hint: The paid oklch-solver skill on Agensi');
    }
    await expect(readdir(out)).rejects.toThrow(/ENOENT/);
  });

  it('refuses Tailwind and DTCG without a key, and names them', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    const result = await free(['solve', config, '--format', 'css,tailwind', '--format', 'dtcg']);
    expectResult(result, 4, 'stderr', '--format: got "tailwind,dtcg" without --key');
  });

  it('says why a key is refused: outdated, naming both dates, or not ours', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    const outdated = await run(['solve', config, '--mode', 'both', '--key', OUTDATED], CONTEXT);
    expectResult(
      outdated,
      4,
      'stderr',
      'a key for CLI releases through 2027-01-14, but this CLI was released 2027-01-15',
    );
    expect(outdated.stderr).toContain('Use the CLI version the paid skill pins');
    const forged = await run(['solve', config, '--mode', 'both', '--key', `${KEY}x`], CONTEXT);
    expectResult(forged, 4, 'stderr', 'not signed by Polykinesis');
  });

  it('refuses every key in a build with no public key', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    const result = await run(['solve', config, '--mode', 'both', '--key', KEY], {
      ...CONTEXT,
      publicKey: undefined,
    });
    expectResult(result, 4, 'stderr', 'has no public key');
  });

  it('gives a refusal as JSON on stdout with --json, still exit 4', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    const result = await free(['solve', config, '--mode', 'dark', '--json']);
    expect(result.code).toBe(4);
    expect(jsonOf(result.stdout)).toMatchObject({ ok: false });
  });

  it('accepts and ignores a key, even an outdated one, where nothing paid is asked', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    expect((await run(['solve', config, '--key', OUTDATED], CONTEXT)).code).toBe(0);
    expect((await paid(['init', at('new.json')])).code).toBe(0);
    await paid(['solve', config, '--mode', 'both', '--out', at('out')]);
    // audit grades both themes for anyone: a buyer's file can be checked without a key.
    const audited = await free(['audit', at('out/tokens.css'), config]);
    expect(audited.code).toBe(0);
    expect(audited.stdout).toContain('## dark: 46 of 46');
  });

  it('exits 2 for two keys or a key with no value', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    expectResult(
      await free(['solve', config, '--key', KEY, `--key=${KEY}`]),
      2,
      'stderr',
      'two keys',
    );
    expect((await free(['solve', config, '--key'])).code).toBe(2);
  });

  it('exits 2 for an empty key, on free and paid requests alike', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    for (const empty of [['--key='], ['--key', ''], ['--key', '  ']]) {
      for (const mode of ['light', 'both']) {
        expectResult(
          await free(['solve', config, '--mode', mode, ...empty]),
          2,
          'stderr',
          '--key: got an empty key',
        );
      }
    }
  });

  it('refuses a key passed without --key, and never echoes it or makes it a path', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    const cases = [
      ['solve', config, KEY],
      [KEY, 'solve', config],
      ['fit', '#2f7cf6', '--against', KEY],
      ['solve', config, KEY, '--json'],
      ['init', KEY],
    ];
    try {
      for (const args of cases) {
        const result = await free(args);
        const output = `${result.stdout}${result.stderr}`;
        expect(result.code).toBe(2);
        expect(output).toContain('the key without --key in front of it');
        expect(output).not.toContain(signatureOf(KEY));
      }
    } finally {
      // Should the guard regress, `init <key>` writes a file by that name in the working
      // directory. Clean it up either way.
      await rm(KEY, { force: true });
    }
  });

  it('never prints a key or writes one into a file', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    const out = at('out');
    const solved = await paid([
      'solve',
      config,
      '--mode',
      'both',
      '--format',
      'css,tailwind,dtcg',
      '--out',
      out,
    ]);
    expect(solved.code).toBe(0);
    const runs = [
      solved,
      await paid(['solve', config, '--mode', 'both', '--json']),
      await paid(['audit', join(out, 'tokens.css'), config]),
      await paid(['fit', '#60a5fa', '--against', '#ffffff']),
      await paid(['fit', '#60a5fa', '--against', '#ffffff', '--json']),
      await paid(['init', at('new.json')]),
      await run(['solve', config, '--mode', 'both', '--key', OUTDATED], CONTEXT),
      await run(['fit', '#60a5fa', '--against', '#ffffff', '--key', OUTDATED, '--json'], CONTEXT),
    ];
    const written = await filesUnder(dir);
    expect(written.length).toBeGreaterThan(3);
    for (const text of [...runs.flatMap((r) => [r.stdout, r.stderr]), ...written]) {
      expect(text).not.toContain(signatureOf(KEY));
      expect(text).not.toContain(signatureOf(OUTDATED));
    }
  });

  it('writes a light theme only without a key', async () => {
    const config = await writeConfig('c.json', defaultConfig);
    expect((await free(['solve', config, '--out', at('out')])).code).toBe(0);
    const css = await readFile(at('out/tokens.css'), 'utf8');
    expect(css).toContain(':root {');
    expect(css).not.toContain('[data-theme="dark"] {');
  });

  it('reads a colour without a key: before only, exit by its own verdict', async () => {
    const passing = await free(['fit', '#2563eb', '--against', '#ffffff', '--json']);
    expect(passing.code).toBe(0);
    const body = jsonOf(passing.stdout);
    expect(body).toMatchObject({ ok: true, required: 4.5 });
    expect(body['before']).toMatchObject({ h: 262.88, c: 0.2152 });
    expect(body).not.toHaveProperty('after');
    expect(body).not.toHaveProperty('movedBy');
    expect(body).not.toHaveProperty('result');

    const failing = await free(['fit', '#2f7cf6', '--against', '#ffffff']);
    expect(failing.code).toBe(1);
    expect(failing.stdout).toContain('Below 4.5:1 as given.');
    expect(failing.stdout).toContain('Fitting it needs a key');
    expect(failing.stdout).not.toContain('after');
  });

  it('refuses fit with a bad key rather than falling back to reading', async () => {
    const result = await run(
      ['fit', '#2f7cf6', '--against', '#ffffff', '--key', OUTDATED],
      CONTEXT,
    );
    expectResult(result, 4, 'stderr', 'releases through 2027-01-14');
  });
});
