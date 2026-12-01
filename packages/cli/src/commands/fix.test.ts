import { readFileSync } from 'node:fs';
import { link, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { focusRuleCss, shadcn } from '../libraries/shadcn.ts';
import { ratio } from '../report.ts';
import { checkCommand } from './check.ts';
import { defaultOut, fixCommand } from './fix.ts';

/** The link misses 4.5 in light; dark is fine. */
const CSS = `:root {
  --blue-600: #2f7cf6;
  --color-bg: #f6f8fa;
  --color-fg: #1f2328;
  --color-link: var(--blue-600);
}
@media (prefers-color-scheme: dark) {
  :root {
    --color-bg: #0d1117;
    --color-fg: #e6edf3;
    --color-link: #4493f8;
  }
}
`;

const THEMES = [
  { name: 'light', selector: ':root' },
  { name: 'dark', selector: ':root', media: '(prefers-color-scheme: dark)' },
];
const PAIRS = {
  themes: THEMES,
  pairs: [
    { label: 'Text', foreground: '--color-fg', background: '--color-bg', kind: 'text' },
    { label: 'Link', foreground: '--color-link', background: '--color-bg', kind: 'text' },
  ],
};

let dir = '';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'oklch-solver-fix-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function files(css: string, pairs: unknown = PAIRS): Promise<{ css: string; pairs: string }> {
  const paths = { css: join(dir, 'styles.css'), pairs: join(dir, 'pairs.json') };
  await writeFile(paths.css, css);
  await writeFile(paths.pairs, JSON.stringify(pairs));
  return paths;
}

const fix = (paths: { css: string; pairs: string }, out?: string) =>
  fixCommand({ ...paths, out, json: false });

describe('check --fix', () => {
  it('writes a repaired copy that check passes, and never touches the source', async () => {
    const paths = await files(CSS);
    const outcome = await fix(paths);
    expect(outcome.kind).toBe('pass');
    if (outcome.kind !== 'pass') return;

    expect(await readFile(paths.css, 'utf8')).toBe(CSS);
    const copy = join(dir, 'styles.fixed.css');
    const fixed = await readFile(copy, 'utf8');
    expect(fixed.startsWith('/* Repaired by oklch-solver check --fix from styles.css.')).toBe(true);
    expect((await checkCommand({ css: copy, pairs: paths.pairs, json: false })).kind).toBe('pass');

    // The repair lands on the declaration that holds the colour, past the var() hop, and
    // nothing else in the file moves.
    const changed = fixed
      .split('\n')
      .slice(1)
      .filter((line, i) => line !== CSS.split('\n')[i]);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatch(/^ {2}--blue-600: oklch\([\d.]+ [\d.]+ [\d.]+\);$/);
    expect(outcome.output).toMatch(/## Repaired 1 value\n/);
    expect(outcome.output).toMatch(/\| --blue-600 \| 2 \| #2f7cf6 \| oklch\(/);
    expect(outcome.output).toContain('styles.css is unchanged');
  });

  it('solves a value shared across themes against every background it meets', async () => {
    // --brand paints the link in both themes, so one value must clear both backgrounds.
    // #bbbbbb misses 3:1 on white and clears it on #111111; the repair must keep both.
    const css = ':root { --brand: #bbbbbb; --bg: #ffffff; }\n.dark { --bg: #111111; }';
    const pairs = {
      themes: [
        { name: 'light', selector: ':root' },
        { name: 'dark', selector: '.dark' },
      ],
      pairs: [{ label: 'Brand', foreground: '--brand', background: '--bg', kind: 'non-text' }],
    };
    const paths = await files(css, pairs);
    const outcome = await fix(paths);
    expect(outcome.kind).toBe('pass');
    if (outcome.kind === 'pass') expect(outcome.output).toMatch(/## Repaired 1 value/);
    const copy = join(dir, 'styles.fixed.css');
    expect((await checkCommand({ css: copy, pairs: paths.pairs, json: false })).kind).toBe('pass');
  });

  it('writes nothing when no lightness clears every background, and says why', async () => {
    const css = ':root { --fg: #777777; --white: #ffffff; --black: #000000; }';
    const pairs = {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [
        { label: 'On white', foreground: '--fg', background: '--white', kind: 'text' },
        { label: 'On black', foreground: '--fg', background: '--black', kind: 'text' },
      ],
    };
    const paths = await files(css, pairs);
    const outcome = await fix(paths);
    expect(outcome.kind).toBe('unmet');
    if (outcome.kind === 'unmet') {
      expect(outcome.output).toContain('## Not repaired: 1 conflict. Nothing written.');
      expect(outcome.output).toContain(
        '--fg (line 1): no lightness clears every background it is paired with (--white, --black)',
      );
    }
    expect(await readdir(dir)).toEqual(['pairs.json', 'styles.css']);
  });

  it('writes nothing when a repaired value is another pair’s background and breaks it', async () => {
    // --x fails as text on white; moving it darker breaks --z, which sits on --x.
    const css = ':root { --x: #aaaaaa; --y: #ffffff; --z: #333333; }';
    const pairs = {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [
        { label: 'X on Y', foreground: '--x', background: '--y', kind: 'text' },
        { label: 'Z on X', foreground: '--z', background: '--x', kind: 'text' },
      ],
    };
    const paths = await files(css, pairs);
    const outcome = await fix(paths);
    expect(outcome.kind).toBe('unmet');
    if (outcome.kind === 'unmet') {
      expect(outcome.output).toMatch(
        /- Z on X \(light\): [\d.]+:1 after the repair, needs 4\.50:1/,
      );
    }
    expect(await readdir(dir)).toEqual(['pairs.json', 'styles.css']);
  });

  it('writes nothing for a side it cannot read, giving check’s reason', async () => {
    const css = ':root { --fg: light-dark(#777, #888); --bg: #ffffff; --ok: #777777; }';
    const pairs = {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [
        { label: 'Unread', foreground: '--fg', background: '--bg', kind: 'text' },
        { label: 'Fixable', foreground: '--ok', background: '--bg', kind: 'text' },
      ],
    };
    const outcome = await fix(await files(css, pairs));
    expect(outcome.kind).toBe('unmet');
    if (outcome.kind === 'unmet') expect(outcome.output).toContain('- Unread: cannot read --fg');
  });

  it('raises a translucent value’s alpha, keeping its colour', async () => {
    // White at 15% on oklch(0.145 0 0) paints 1.47:1; a border needs 3:1, and the repair
    // aims for 3.1. culori, independently: 3.02:1 at 34%, 3.14:1 at 35%.
    const css = ':root { --input: oklch(1 0 0 / 15%); --bg: oklch(0.145 0 0); }';
    const pairs = {
      themes: [{ name: 'dark', selector: ':root' }],
      pairs: [{ label: 'Input', foreground: '--input', background: '--bg', kind: 'non-text' }],
    };
    const paths = await files(css, pairs);
    const outcome = await fix(paths);
    if (outcome.kind !== 'pass') return expect.fail(outcome.kind);
    expect(outcome.output).toMatch(
      /\| --input \| 1 \| oklch\(1 0 0 \/ 15%\) \| oklch\(1 0 0 \/ 35%\) \| 3\.13:1 \|/,
    );
    const copy = join(dir, 'styles.fixed.css');
    expect(await readFile(copy, 'utf8')).toContain('--input: oklch(1 0 0 / 35%);');
    expect((await checkCommand({ css: copy, pairs: paths.pairs, json: false })).kind).toBe('pass');
  });

  it('takes an alpha that clears the ratio but not the headroom, as fit takes a bound', async () => {
    // #757575 at 99% paints about 4.52:1 on white and at 98% about 4.43:1, so no alpha
    // below opaque reaches 4.6: the search falls back to the ratio alone, and takes 99%.
    const css = ':root { --text: rgb(117 117 117 / 50%); --bg: #ffffff; }';
    const pairs = {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [{ label: 'Text', foreground: '--text', background: '--bg', kind: 'text' }],
    };
    const paths = await files(css, pairs);
    const outcome = await fix(paths);
    if (outcome.kind !== 'pass') return expect.fail(outcome.kind);
    const after =
      /\| --text \| 1 \| rgb\(117 117 117 \/ 50%\) \| (oklch\([^)]*\)) \| ([\d.]+):1 \|/.exec(
        outcome.output,
      );
    expect(after?.[1]).toMatch(/ \/ 99%\)$/);
    expect(Number(after?.[2])).toBeGreaterThanOrEqual(4.5);
    expect(Number(after?.[2])).toBeLessThan(4.6);
    const copy = join(dir, 'styles.fixed.css');
    expect((await checkCommand({ css: copy, pairs: paths.pairs, json: false })).kind).toBe('pass');
  });

  it('names a translucent value no alpha below opaque can repair, and writes nothing', async () => {
    // #767676 at 99% paints #777777, 4.48:1 on white: only opaque clears 4.5.
    const onlyOpaque = ':root { --text: rgb(118 118 118 / 50%); --bg: #ffffff; }';
    // Mid grey misses 4.5 on white even opaque.
    const never = ':root { --text: rgb(128 128 128 / 50%); --bg: #ffffff; }';
    const pairs = {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [{ label: 'Text', foreground: '--text', background: '--bg', kind: 'text' }],
    };
    for (const [css, advice] of [
      [onlyOpaque, 'No alpha below opaque clears every background it is paired with'],
      [never, 'No opacity of this colour clears every background it is paired with'],
    ] as const) {
      const outcome = await fix(await files(css, pairs));
      if (outcome.kind !== 'unmet') return expect.fail(outcome.kind);
      expect(outcome.output).toMatch(
        /- --text \(line 1\): translucent at 50%, which paints [\d.]+:1 on --bg for Text \(light\), needing 4\.50:1\./,
      );
      expect(outcome.output).toContain(advice);
      expect(await readdir(dir)).toEqual(['pairs.json', 'styles.css']);
    }
  });

  it('repairs an opaque value beside a translucent one that holds', async () => {
    const css = ':root { --veil: rgb(0 0 0 / 80%); --link: #8ab4f8; --bg: #ffffff; }';
    const pairs = {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [
        { label: 'Veil', foreground: '--veil', background: '--bg', kind: 'text' },
        { label: 'Link', foreground: '--link', background: '--bg', kind: 'text' },
      ],
    };
    const paths = await files(css, pairs);
    const outcome = await fix(paths);
    if (outcome.kind !== 'pass') return expect.fail(outcome.kind);
    expect(outcome.output).toMatch(/## Repaired 1 value\n[\s\S]*\| --link \|/);
    const fixed = await readFile(join(dir, 'styles.fixed.css'), 'utf8');
    expect(fixed).toContain('--veil: rgb(0 0 0 / 80%);');
  });

  it('writes nothing when every pair already holds', async () => {
    const paths = await files(CSS.replace('#2f7cf6', '#0969da'));
    const outcome = await fix(paths);
    expect(outcome.kind).toBe('pass');
    if (outcome.kind === 'pass')
      expect(outcome.output).toContain('nothing to repair. Nothing written.');
    expect(await readdir(dir)).toEqual(['pairs.json', 'styles.css']);
  });

  it('replaces its own earlier copy, and refuses to overwrite any other file', async () => {
    const paths = await files(CSS);
    expect((await fix(paths)).kind).toBe('pass');
    expect((await fix(paths)).kind).toBe('pass');

    const foreign = join(dir, 'theirs.css');
    await writeFile(foreign, 'body {}');
    expect(await fix(paths, foreign)).toMatchObject({
      kind: 'invalid',
      errors: [{ path: '--out' }],
    });
    expect(await readFile(foreign, 'utf8')).toBe('body {}');
  });

  it('refuses --out pointing at the source', async () => {
    const paths = await files(CSS);
    expect(await fix(paths, paths.css)).toMatchObject({
      kind: 'invalid',
      errors: [{ path: '--out', expected: 'a path other than the stylesheet' }],
    });
  });

  it('refuses --out that reaches the source through a symlink or a hard link', async () => {
    // A source that carries the header, as a copy swapped into place does, would otherwise
    // pass the check that guards a foreign file.
    const source = `/* Repaired by oklch-solver check --fix from old.css. */\n${CSS}`;
    const paths = await files(source);
    const linked = join(dir, 'linked.css');
    const hard = join(dir, 'hard.css');
    await symlink(paths.css, linked);
    await link(paths.css, hard);
    for (const out of [linked, hard]) {
      expect(await fix(paths, out)).toMatchObject({
        kind: 'invalid',
        errors: [{ path: '--out', expected: 'a path other than the stylesheet' }],
      });
    }
    expect(await readFile(paths.css, 'utf8')).toBe(source);
  });

  it('writes nothing for a value whose var() another theme resolves past', async () => {
    // Light falls back to #999; dark declares --brand, so the same declaration paints #fff
    // there. A literal in its place would change dark, which no failing pair asked for.
    const css =
      ':root { --fg: var(--brand, #999); --bg: #fff; }\n.dark { --brand: #fff; --bg: #000; }';
    const pairs = {
      themes: [
        { name: 'light', selector: ':root' },
        { name: 'dark', selector: '.dark' },
      ],
      pairs: [{ label: 'Text', foreground: '--fg', background: '--bg', kind: 'large-text' }],
    };
    const paths = await files(css, pairs);
    const outcome = await fix(paths);
    expect(outcome.kind).toBe('unmet');
    if (outcome.kind === 'unmet') {
      expect(outcome.output).toContain(
        '--fg (line 1): its value, var(--brand, #999), goes through var() and paints different colours in different themes (#999, #fff)',
      );
    }
    expect(await readdir(dir)).toEqual(['pairs.json', 'styles.css']);
  });

  it('repairs the !important declaration the browser paints, and keeps it important', async () => {
    const css = ':root { --fg: #999 !important; --bg: #fff; }\n:root { --fg: #888; }';
    const pairs = {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [{ label: 'Text', foreground: '--fg', background: '--bg', kind: 'text' }],
    };
    const paths = await files(css, pairs);
    expect((await fix(paths)).kind).toBe('pass');
    const copy = join(dir, 'styles.fixed.css');
    const lines = (await readFile(copy, 'utf8')).split('\n');
    expect(lines[1]).toMatch(/^:root \{ --fg: oklch\([\d.]+ 0 0\) !important; --bg: #fff; \}$/);
    expect(lines[2]).toBe(':root { --fg: #888; }');
    expect((await checkCommand({ css: copy, pairs: paths.pairs, json: false })).kind).toBe('pass');
  });

  it('writes a translucent repair on the emission lattice, whatever chroma it was given', async () => {
    const css = ':root { --fg: oklch(0.50004 0.0000001 200.004 / 30%); --bg: #fff; }';
    const pairs = {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [{ label: 'Text', foreground: '--fg', background: '--bg', kind: 'text' }],
    };
    const paths = await files(css, pairs);
    expect((await fix(paths)).kind).toBe('pass');
    const fixed = await readFile(join(dir, 'styles.fixed.css'), 'utf8');
    expect(fixed).toMatch(/--fg: oklch\(0\.5 0 200 \/ \d+%\);/);
  });

  it('gives check’s report with the conflicts as JSON when it writes nothing', async () => {
    const css = ':root { --fg: #777777; --white: #ffffff; --black: #000000; }';
    const pairs = {
      themes: [{ name: 'light', selector: ':root' }],
      pairs: [
        { label: 'On white', foreground: '--fg', background: '--white', kind: 'text' },
        { label: 'On black', foreground: '--fg', background: '--black', kind: 'text' },
      ],
    };
    const paths = await files(css, pairs);
    const outcome = await fixCommand({ ...paths, out: undefined, json: true });
    if (outcome.kind !== 'unmet') return expect.fail(outcome.kind);
    const json: unknown = JSON.parse(outcome.output);
    expect(json).toMatchObject({
      ok: false,
      themes: [{ theme: 'light', checked: 2 }],
      notes: [],
      changes: [],
      conflicts: [expect.stringContaining('--fg (line 1): no lightness clears')],
      file: null,
    });
  });

  it('gives the changes and the regraded report as JSON', async () => {
    const paths = await files(CSS);
    const outcome = await fixCommand({ ...paths, out: undefined, json: true });
    if (outcome.kind !== 'pass') return expect.fail(outcome.kind);
    const json: unknown = JSON.parse(outcome.output);
    expect(json).toMatchObject({
      ok: true,
      file: join(dir, 'styles.fixed.css'),
      changes: [{ property: '--blue-600', line: 2, before: '#2f7cf6' }],
      conflicts: [],
    });
    const changes = z
      .object({ changes: z.array(z.object({ tightest: z.number(), tightestText: z.string() })) })
      .parse(json).changes;
    expect(changes.map((c) => c.tightestText)).toEqual(changes.map((c) => ratio(c.tightest)));
  });
});

describe('defaultOut', () => {
  it('puts .fixed before .css, beside the source', () => {
    expect(defaultOut('src/styles.css')).toBe('src/styles.fixed.css');
    expect(defaultOut('theme.CSS')).toBe('theme.fixed.css');
    expect(defaultOut('tokens')).toBe('tokens.fixed.css');
  });
});

describe('check --fix on painted pairs', () => {
  const SHADCN = readFileSync(new URL('../fixtures/shadcn-neutral.css', import.meta.url), 'utf8');
  const lineOf = (text: string, needle: string): number =>
    text.split('\n').findIndex((line) => line.includes(needle)) + 1;
  const HALO = {
    label: 'Focus ring as painted (ring-ring/50)',
    foreground: '--ring',
    background: '--background',
    kind: 'non-text',
    alpha: 0.5,
  };
  const RING = {
    themes: [
      { name: 'light', selector: ':root' },
      { name: 'dark', selector: '.dark' },
    ],
    pairs: [
      HALO,
      { ...HALO, label: 'Focus ring as painted, on card', background: '--card' },
      { label: 'Focus ring on card', foreground: '--ring', background: '--card', kind: 'non-text' },
    ],
  };

  it('keeps the halo when no rule draws the ring solid, and says what that costs', async () => {
    const paths = await files(SHADCN, RING);
    const json = await fixCommand({ ...paths, out: undefined, json: true });
    if (json.kind !== 'pass') return expect.fail(json.kind);
    const light = lineOf(SHADCN, '--ring: oklch(0.708 0 0);');
    const dark = lineOf(SHADCN, '--ring: oklch(0.556 0 0);');
    expect(JSON.parse(json.output)).toMatchObject({
      ok: true,
      changes: [
        { property: '--ring', line: light, after: 'oklch(0.2669 0 0)', band: 'near-black' },
        { property: '--ring', line: dark, after: 'oklch(0.7702 0 0)', band: 'visibly lighter' },
      ],
    });
    const copy = join(dir, 'styles.fixed.css');
    expect((await checkCommand({ css: copy, pairs: paths.pairs, json: false })).kind).toBe('pass');

    const markdown = await fix(paths);
    if (markdown.kind !== 'pass') return expect.fail(markdown.kind);
    expect(markdown.output).toContain(
      `--ring (line ${String(light)}) is solved as painted at its class's opacity, and turns near-black. Anything drawn in it solid, such as a focus border, changes with it.`,
    );
  });

  it('solves a translucent ring as painted too, keeping its alpha, as the suggestion says', async () => {
    // The class caps it at 50%, so raising its own alpha cannot clear: lightness has to move.
    const css = SHADCN.replace('--ring: oklch(0.708 0 0);', '--ring: oklch(0.708 0 0 / 90%);');
    const paths = await files(css, RING);
    const checked = await checkCommand({ ...paths, json: true });
    if (checked.kind !== 'unmet') return expect.fail(checked.kind);
    const suggestion = z
      .object({
        suggestions: z.array(
          z.object({ themes: z.array(z.object({ keepHalo: z.object({ band: z.string() }) })) }),
        ),
      })
      .parse(JSON.parse(checked.output));
    const outcome = await fixCommand({ ...paths, out: undefined, json: true });
    if (outcome.kind !== 'pass') return expect.fail(outcome.kind);
    const light = lineOf(css, '--ring: oklch(0.708 0 0 / 90%);');
    const change = z
      .object({
        changes: z.array(z.object({ line: z.number(), after: z.string(), band: z.string() })),
      })
      .parse(JSON.parse(outcome.output))
      .changes.find((entry) => entry.line === light);
    expect(change?.after).toMatch(/^oklch\(0\.\d+ 0 0 \/ 90%\)$/);
    expect(change?.band).toBe('near-black');
    expect(suggestion.suggestions[0]?.themes[0]?.keepHalo.band).toBe(change?.band);
  });

  it('moves light only, and a little, once the rule is in', async () => {
    const paths = await files(`${SHADCN}\n${focusRuleCss(shadcn)}`, RING);
    const outcome = await fixCommand({ ...paths, out: undefined, json: true });
    if (outcome.kind !== 'pass') return expect.fail(outcome.kind);
    const parsed = z
      .object({ changes: z.array(z.object({ property: z.string(), after: z.string() })) })
      .parse(JSON.parse(outcome.output));
    expect(parsed.changes).toHaveLength(1);
    const lightness = Number(/^oklch\(([\d.]+) 0 0\)$/.exec(parsed.changes[0]?.after ?? '')?.[1]);
    expect(lightness).toBeGreaterThan(0.65);
    expect(lightness).toBeLessThan(0.708);
    expect(outcome.output).not.toContain('"band"');
  });
});
