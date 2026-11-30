import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectProject, projectRoot } from './detect.ts';

let dir: string;
const at = (...parts: string[]) => join(dir, ...parts);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'oklch-solver-detect-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('projectRoot', () => {
  it('finds the project above a config kept in a subdirectory', async () => {
    await mkdir(at('config'));
    await writeFile(at('package.json'), '{}');
    expect(await projectRoot(at('config'), dir)).toBe(dir);
  });

  it('stops at the nearest package.json, as in a monorepo app', async () => {
    await mkdir(at('apps', 'web'), { recursive: true });
    await writeFile(at('package.json'), '{}');
    await writeFile(at('apps', 'web', 'package.json'), '{}');
    expect(await projectRoot(at('apps', 'web'), dir)).toBe(at('apps', 'web'));
  });

  it('never climbs above the directory the command ran in', async () => {
    await mkdir(at('repo', 'config'), { recursive: true });
    await writeFile(at('package.json'), '{}');
    expect(await projectRoot(at('repo', 'config'), at('repo'))).toBe(at('repo', 'config'));
  });

  it('uses a config directory outside the working directory as it is', async () => {
    await mkdir(at('elsewhere', 'config'), { recursive: true });
    await mkdir(at('work'));
    await writeFile(at('elsewhere', 'package.json'), '{}');
    expect(await projectRoot(at('elsewhere', 'config'), at('work'))).toBe(
      at('elsewhere', 'config'),
    );
  });
});

describe('detectProject', () => {
  it('notes a stylesheet components.json names that is missing, and reads the default', async () => {
    await mkdir(at('app'));
    await writeFile(
      at('components.json'),
      JSON.stringify({ tailwind: { css: 'src/styles/globals.css' } }),
    );
    await writeFile(
      at('app', 'globals.css'),
      ':root { --background: oklch(1 0 0); }\n.dark { --background: oklch(0.145 0 0); }\n',
    );
    const found = await detectProject(dir);
    expect(found.notes).toContain(
      'components.json names src/styles/globals.css, which does not exist; looked for app/globals.css, src/index.css, src/app/globals.css instead.',
    );
    expect(found.darkClass).toBe(true);
    expect(found.evidence).toContain('dark mode on .dark (app/globals.css)');
  });

  it('notes a missing default it names once, and does not look for it twice', async () => {
    await writeFile(
      at('components.json'),
      JSON.stringify({ tailwind: { css: 'app/globals.css' } }),
    );
    const found = await detectProject(dir);
    expect(found.notes).toEqual([
      'components.json names app/globals.css, which does not exist; looked for src/index.css, src/app/globals.css instead.',
    ]);
    expect(found.darkClass).toBe(false);
  });
});
