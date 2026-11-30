/**
 * `init --detect`: what the project already uses, so the agent does not have to guess it.
 *
 * Reads three places and nothing else, read-only: `package.json`, `components.json`, and
 * the stylesheet `components.json` names, or else (or if that one is missing) the first of
 * `app/globals.css`, `src/index.css` and `src/app/globals.css`. All three are read from the
 * project root `projectRoot` finds, never above the directory the command ran in. A path
 * `components.json` names outside the project is not followed. A file that cannot be read
 * or parsed is a note, never an error: detection saves a guess, and the config it feeds is
 * reviewed before anything is solved.
 */
import { readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { findThemes } from './css-read.ts';
import { errorCode } from './commands/shared.ts';

export const STYLESHEETS = ['app/globals.css', 'src/index.css', 'src/app/globals.css'] as const;

export interface Detection {
  /** `components.json` exists and parses. */
  readonly shadcn: boolean;
  /** The Tailwind major in use: from package.json, else from the stylesheet's imports. */
  readonly tailwind: 3 | 4 | undefined;
  /** Dark mode by class: a `.dark` theme block or `@custom-variant dark` on `.dark`. */
  readonly darkClass: boolean;
  /** One line per finding, naming the file it came from. */
  readonly evidence: readonly string[];
  /** Files that could not be read or used, and why. */
  readonly notes: readonly string[];
}

type Read =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable'; readonly why: string };

async function readProjectFile(root: string, path: string): Promise<Read> {
  try {
    return { kind: 'text', text: await readFile(join(root, path), 'utf8') };
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'absent' };
    return { kind: 'unreadable', why: code ?? 'unreadable' };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return undefined;
  }
}

/** The `tailwindcss` range package.json declares, from either dependency list. */
function tailwindRange(manifest: Record<string, unknown>): string | undefined {
  for (const field of ['dependencies', 'devDependencies']) {
    const deps = manifest[field];
    if (!isRecord(deps) || !Object.hasOwn(deps, 'tailwindcss')) continue;
    const range = deps['tailwindcss'];
    if (typeof range === 'string') return range;
  }
  return undefined;
}

const DARK_VARIANT = /@custom-variant\s+dark\s*\(\s*&:(?:is|where)\(\s*\.dark\b/;
const TAILWIND_4_IMPORT = /@import\s+["']tailwindcss["']/;
const TAILWIND_3_DIRECTIVE = /@tailwind\s+(?:base|components|utilities)\b/;

/** A project-relative path that stays inside the project, or undefined. */
function inside(path: string): string | undefined {
  const normal = normalize(path);
  if (isAbsolute(normal) || normal === '..' || normal.startsWith(`..${sep}`)) return undefined;
  return normal;
}

/**
 * Whether `dir` holds `package.json`. A lookup that fails other than by absence counts as
 * yes, so `detectProject` reads the file there and notes why it cannot.
 */
async function holdsManifest(dir: string): Promise<boolean> {
  try {
    await stat(join(dir, 'package.json'));
    return true;
  } catch (error) {
    const code = errorCode(error);
    return code !== 'ENOENT' && code !== 'ENOTDIR';
  }
}

/**
 * The directory to detect from: the nearest one holding `package.json`, from `start` (the
 * config's directory) up to `stop` (where the command ran) and no further, so a config in
 * `config/` or in a monorepo's `apps/web/` finds its project and nothing above `stop` is
 * read. A `start` outside `stop` is used as it is. With no `package.json` on the way, `start`.
 */
export async function projectRoot(start: string, stop: string): Promise<string> {
  const from = resolve(start);
  const limit = resolve(stop);
  const within = relative(limit, from);
  const climbs = !isAbsolute(within) && within !== '..' && !within.startsWith(`..${sep}`);
  for (let dir = from; ; dir = dirname(dir)) {
    if (await holdsManifest(dir)) return dir;
    if (!climbs || dir === limit || dir === dirname(dir)) return from;
  }
}

export async function detectProject(root: string): Promise<Detection> {
  const evidence: string[] = [];
  const notes: string[] = [];
  let tailwind: 3 | 4 | undefined;

  const manifest = await readProjectFile(root, 'package.json');
  if (manifest.kind === 'unreadable')
    notes.push(`package.json could not be read (${manifest.why}).`);
  if (manifest.kind === 'text') {
    const parsed = parseJson(manifest.text);
    const range = isRecord(parsed) ? tailwindRange(parsed) : undefined;
    if (!isRecord(parsed)) notes.push('package.json is not a JSON object, so it was not read.');
    const major = range === undefined ? undefined : /(\d+)/.exec(range)?.[1];
    if (range !== undefined && major === undefined) {
      notes.push(
        `package.json gives tailwindcss as ${JSON.stringify(range)}, with no version to read.`,
      );
    }
    if (major !== undefined) {
      tailwind = Number(major) >= 4 ? 4 : 3;
      evidence.push(`Tailwind ${String(tailwind)} (package.json: tailwindcss ${range ?? ''})`);
    }
  }

  let shadcn = false;
  let named: string | undefined;
  const components = await readProjectFile(root, 'components.json');
  if (components.kind === 'unreadable') {
    notes.push(`components.json could not be read (${components.why}).`);
  }
  if (components.kind === 'text') {
    const parsed = parseJson(components.text);
    if (isRecord(parsed)) {
      shadcn = true;
      evidence.push('shadcn/ui (components.json)');
      const settings = parsed['tailwind'];
      const css = isRecord(settings) ? settings['css'] : undefined;
      if (typeof css === 'string' && css !== '') {
        named = inside(css);
        if (named === undefined) {
          notes.push(
            `components.json names ${JSON.stringify(css)}, outside the project; not read.`,
          );
        }
      }
    } else {
      notes.push('components.json is not a JSON object, so it was not read.');
    }
  }

  let darkClass = false;
  const fallback = STYLESHEETS.filter((path) => path !== named);
  for (const path of named === undefined ? STYLESHEETS : [named, ...fallback]) {
    const sheet = await readProjectFile(root, path);
    if (sheet.kind === 'absent') {
      if (path === named) {
        notes.push(
          `components.json names ${named}, which does not exist; looked for ${fallback.join(', ')} instead.`,
        );
      }
      continue;
    }
    if (sheet.kind === 'unreadable') {
      notes.push(`${path} could not be read (${sheet.why}).`);
      break;
    }
    const themes = findThemes(sheet.text, path);
    const classTheme = themes.kind === 'valid' && themes.value.some((t) => t.selector === '.dark');
    if (classTheme || DARK_VARIANT.test(sheet.text)) {
      darkClass = true;
      evidence.push(`dark mode on .dark (${path})`);
    }
    if (tailwind === undefined && TAILWIND_4_IMPORT.test(sheet.text)) {
      tailwind = 4;
      evidence.push(`Tailwind 4 (${path}: @import "tailwindcss")`);
    } else if (tailwind === undefined && TAILWIND_3_DIRECTIVE.test(sheet.text)) {
      tailwind = 3;
      evidence.push(`Tailwind 3 (${path}: @tailwind)`);
    }
    break;
  }

  return { shadcn, tailwind, darkClass, evidence, notes };
}
