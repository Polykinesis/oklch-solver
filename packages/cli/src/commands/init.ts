/**
 * `oklch-solver init [path] [--brand key=colour ...] [--detect]`: write a config with a
 * `$schema` pointer.
 *
 * Never overwrites. A config is the one file in this flow a person edits by hand.
 *
 * - Without `--brand`, the default config with three placeholder products.
 * - `--brand app=#2563eb`, repeatable: one product per brand, its hue, chroma and lightness
 *   read exactly as `fit` reads `before` (see `asEmitted`), named after the key in title
 *   case. The first brand's hue tints the greys, unless it is grey itself and has none.
 *   Nothing is copied by hand, so nothing drifts.
 * - `--detect`: shadcn/ui, Tailwind 4 and dark mode by class, read from the project root
 *   (see detect.ts), set `darkSelector`, and `tailwind` for shadcn on Tailwind 4 only, the
 *   one case where the command it prints writes `tokens.tailwind.css` for them.
 *
 * Prints what it read and one next command. With a valid key it is the paid command, with
 * `--key <key>` written as that placeholder: the key itself is never printed.
 */
import { writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import type { Oklch } from '@polykinesis/oklch-solver';
import { defaultConfig, formatOklch } from '@polykinesis/oklch-solver';
import type { ConfigError } from '../config.ts';
import { KEY_PATTERN, parseConfig } from '../config.ts';
import type { Detection } from '../detect.ts';
import { detectProject, projectRoot } from '../detect.ts';
import { asEmitted, parseColor } from '../input.ts';
import type { CommandOutcome } from './shared.ts';
import { errorCode, fsError, invalid, packageVersion, shellWord } from './shared.ts';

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
  /** `key=colour` as typed, in order. */
  readonly brands?: readonly string[];
  readonly detect?: boolean;
  /** A valid key was given: the next command printed is the paid one. */
  readonly unlocked?: boolean;
}

interface Brand {
  readonly key: string;
  readonly name: string;
  readonly given: string;
  readonly color: Oklch;
}

/** `docs-site` as `Docs Site`. */
const titleCase = (key: string): string =>
  key
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

function parseBrands(
  inputs: readonly string[],
): { kind: 'valid'; value: Brand[] } | { kind: 'invalid'; errors: ConfigError[] } {
  const errors: ConfigError[] = [];
  const brands: Brand[] = [];
  const seen = new Map<string, number>();
  inputs.forEach((input, i) => {
    const path = `--brand[${String(i)}]`;
    const split = input.indexOf('=');
    if (split <= 0) {
      errors.push({
        path,
        got: JSON.stringify(input),
        expected: 'key=colour, such as app=#2563eb',
        hint: "Quote it so the shell keeps the #: --brand 'app=#2563eb'.",
      });
      return;
    }
    const key = input.slice(0, split).trim();
    const given = input.slice(split + 1).trim();
    if (!KEY_PATTERN.test(key)) {
      errors.push({
        path,
        got: JSON.stringify(key),
        expected: 'a key of lowercase letters and digits with single hyphens, such as app',
        hint: 'The key names the tokens: accent-<key>.',
      });
      return;
    }
    const first = seen.get(key);
    if (first !== undefined) {
      errors.push({
        path,
        got: JSON.stringify(key),
        expected: 'a key no other --brand uses',
        hint: `--brand[${String(first)}] already uses ${key}.`,
      });
      return;
    }
    seen.set(key, i);
    const color = parseColor(given, path);
    if (color.kind === 'invalid') {
      errors.push(...color.errors);
      return;
    }
    brands.push({ key, name: titleCase(key), given, color: asEmitted(color.value) });
  });
  return errors.length > 0 ? { kind: 'invalid', errors } : { kind: 'valid', value: brands };
}

/** The one case `tokens.tailwind.css` applies: config and next command both follow it. */
const tailwindOutput = (found: Detection | undefined): boolean => found?.tailwind === 4;

/** The brand whose hue tints the greys: the first, unless it is grey and has no hue. */
const tintOf = (brands: readonly Brand[]): Brand | undefined => {
  const [first] = brands;
  return first !== undefined && first.color.c > 0 ? first : undefined;
};

function configDocument(version: string, brands: readonly Brand[], found?: Detection): object {
  const [first] = brands;
  const tint = tintOf(brands);
  const products =
    brands.length === 0
      ? defaultConfig.products
      : brands.map(({ key, name, color }) => ({
          key,
          name,
          hue: color.h,
          chroma: color.c,
          lightness: color.l,
        }));
  return {
    $schema: schemaUrl(version),
    neutral: { ...defaultConfig.neutral, ...(tint === undefined ? {} : { hue: tint.color.h }) },
    products,
    semantics: defaultConfig.semantics,
    ...(found?.darkClass === true ? { darkSelector: '.dark' } : {}),
    ...(found?.shadcn === true && tailwindOutput(found)
      ? { tailwind: { names: 'shadcn', ...(first === undefined ? {} : { primary: first.key }) } }
      : {}),
  };
}

/** The one command to run next, fitted to what was detected and whether a key unlocks it. */
function nextCommand(path: string, found: Detection | undefined, unlocked: boolean): string {
  const config = shellWord(path);
  if (!unlocked) return `oklch-solver solve ${config} --out tokens`;
  const formats = tailwindOutput(found) ? 'css,tailwind' : 'css';
  return `oklch-solver solve ${config} --mode both --format ${formats} --out tokens --key <key>`;
}

export async function init(options: InitOptions): Promise<CommandOutcome> {
  const { path, json, brands: inputs = [], detect = false, unlocked = false } = options;
  const brands = parseBrands(inputs);
  if (brands.kind === 'invalid') return brands;
  const configDir = dirname(resolve(path));
  const root = detect ? await projectRoot(configDir, process.cwd()) : undefined;
  const found = root === undefined ? undefined : await detectProject(root);
  const document = configDocument(await packageVersion(), brands.value, found);
  // The same parse `solve` runs, so init never writes a config solve would refuse.
  const parsed = parseConfig(document);
  if (parsed.kind === 'invalid') return parsed;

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

  const next = nextCommand(path, found, unlocked);
  if (json) {
    const output = {
      ok: true,
      file: path,
      products: brands.value.map(({ key, name, given, color }) => ({
        key,
        name,
        given,
        css: formatOklch(color),
      })),
      ...(found === undefined
        ? {}
        : {
            detected: {
              root: relative(process.cwd(), root ?? configDir) || '.',
              shadcn: found.shadcn,
              tailwind: found.tailwind ?? null,
              darkClass: found.darkClass,
            },
            evidence: found.evidence,
            notes: found.notes,
          }),
      next,
    };
    return { kind: 'pass', output: `${JSON.stringify(output, null, 2)}\n` };
  }
  if (brands.value.length === 0 && found === undefined) {
    return { kind: 'pass', output: `Wrote ${path}. Edit it, then run:\n\n  ${next}\n` };
  }

  const lines = [`Wrote ${path}.`];
  const [first] = brands.value;
  const tint = tintOf(brands.value);
  if (first !== undefined) {
    lines.push(
      '',
      'Products, each read as fit reads it:',
      ...brands.value.map((b) => `- ${b.name} (${b.key}): ${formatOklch(b.color)} from ${b.given}`),
      tint === undefined
        ? `${first.name} is grey, with no hue to tint the greys: they keep the default, ${String(defaultConfig.neutral.hue)}.`
        : `Greys tinted with ${tint.name}'s hue, ${String(tint.color.h)}.`,
    );
  }
  if (found !== undefined) {
    const where =
      root === undefined || root === configDir
        ? ''
        : ` in ${relative(process.cwd(), root) || 'the current directory'}`;
    lines.push(
      '',
      found.evidence.length === 0
        ? `Detected nothing${where}: no shadcn/ui, no Tailwind, no dark mode by class.`
        : `Detected${where}: ${found.evidence.join('; ')}.`,
    );
    if (found.darkClass) lines.push('Set darkSelector to .dark.');
    if (found.shadcn && tailwindOutput(found)) {
      lines.push(
        `Set tailwind to shadcn's names${first === undefined ? '' : `, with ${first.name} as primary`}.`,
      );
    }
    if (found.tailwind === 3) {
      lines.push(
        'Tailwind 3 cannot use tokens.tailwind.css, which needs v4. Write CSS only and map its custom properties in tailwind.config.js by hand.',
      );
    }
    if (found.shadcn && found.tailwind === undefined) {
      lines.push(
        'No Tailwind version found, so tailwind is left unset and the command writes CSS only. On Tailwind 4, set tailwind.names to "shadcn" and add tailwind to --format.',
      );
    }
    lines.push(...found.notes);
    if (!unlocked && (found.darkClass || tailwindOutput(found))) {
      lines.push("Dark themes and Tailwind output need the paid oklch-solver skill's key.");
    }
  }
  lines.push('', 'Review it, then run:', '', `  ${next}`);
  return { kind: 'pass', output: `${lines.join('\n')}\n` };
}
