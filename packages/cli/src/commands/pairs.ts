/**
 * `oklch-solver pairs <file.css> [--out <path>]`: draft the pairs file `check` grades.
 *
 * Free. Finds the themes, drafts pairs from the stylesheet's own names (see pairs-draft.ts)
 * and writes them beside the stylesheet as `pairs.json`, or to `--out`. Never overwrites, as
 * `init` never does: a pairs file is reviewed and edited by hand. Prints why each pair is
 * there, every colour it could not classify, and the `check` command to run next.
 */
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { findThemes, readCss } from '../css-read.ts';
import { draftPairs } from '../pairs-draft.ts';
import type { PairsFile, Theme } from '../pairs.ts';
import { PAIR_RATIOS } from '../pairs.ts';
import { collapseFamilies } from '../report.ts';
import { declaredColours, gradeCss } from './check.ts';
import type { CommandOutcome } from './shared.ts';
import { errorCode, fsError, invalid, packageVersion, readText, shellWord } from './shared.ts';

export interface PairsOptions {
  readonly css: string;
  readonly out: string | undefined;
  readonly json: boolean;
}

export function pairsSchemaUrl(version: string): string {
  return `https://cdn.jsdelivr.net/npm/@polykinesis/oklch-solver-cli@${version}/schema/pairs.schema.json`;
}

/** `styles/app.css` drafts to `styles/pairs.json`. */
export function defaultPairsPath(css: string): string {
  return join(dirname(css), 'pairs.json');
}

const describeTheme = (theme: Theme): string =>
  `${theme.name} (${theme.selector}${theme.media === undefined ? '' : `, @media ${theme.media}`})`;

export async function pairsCommand({ css, out, json }: PairsOptions): Promise<CommandOutcome> {
  const text = await readText(css, '<file.css>');
  if (text.kind === 'invalid') return text;
  const themes = findThemes(text.value, css);
  if (themes.kind === 'invalid') return themes;
  const read = readCss(text.value, css, themes.value);
  if (read.kind === 'invalid') return read;

  const draft = draftPairs(declaredColours(read.value));
  if (draft.pairs.length === 0) {
    return invalid({
      path: '<file.css>',
      got: `${JSON.stringify(css)}: no shadcn/ui colour names and no --x-foreground beside a --x`,
      expected: 'a stylesheet pairs can draft from',
      hint: 'Write pairs.json by hand from the components: each foreground custom property on the background it is painted on.',
    });
  }

  const file: PairsFile = {
    themes: themes.value,
    pairs: draft.pairs.map(({ label, foreground, background, kind, alpha }) => ({
      label,
      foreground,
      background,
      kind,
      required: PAIR_RATIOS[kind],
      alpha: alpha ?? 1,
    })),
    ignore: draft.ignore,
  };
  const graded = gradeCss(text.value, css, file);
  if (graded.kind === 'invalid') return graded;
  const unclassified = graded.value.uncovered;

  const path = out ?? defaultPairsPath(css);
  const document = {
    $schema: pairsSchemaUrl(await packageVersion()),
    themes: themes.value,
    pairs: draft.pairs.map(({ label, foreground, background, kind, alpha }) => ({
      label,
      foreground,
      background,
      kind,
      ...(alpha === undefined ? {} : { alpha }),
    })),
    ...(draft.ignore.length > 0 ? { ignore: draft.ignore } : {}),
  };
  try {
    await writeFile(path, `${JSON.stringify(document, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    if (errorCode(error) === 'EEXIST') {
      return invalid({
        path: out === undefined ? '<file.css>' : '--out',
        got: `${JSON.stringify(path)} already exists`,
        expected: 'a path with no file at it',
        hint: 'pairs never overwrites a pairs file. Review the one there and run check, or give --out another path.',
      });
    }
    const mapped = fsError(error, path, '--out');
    if (mapped === undefined) throw error;
    return invalid({ ...mapped, expected: 'a path in a directory that exists' });
  }

  const command = `oklch-solver check ${shellWord(css)} ${shellWord(path)}`;
  if (json) {
    const output = {
      ok: true,
      file: path,
      themes: themes.value,
      pairs: draft.pairs,
      ignore: draft.ignore,
      unclassified,
      next: command,
    };
    return { kind: 'pass', output: `${JSON.stringify(output, null, 2)}\n` };
  }

  const lines = [
    `Wrote ${path}: ${String(draft.pairs.length)} pairs in ${themes.value.map(describeTheme).join(' and ')}, from ${css}.`,
    '',
    "Pairs, each from the stylesheet's names. Remove any the components never paint together:",
    ...draft.pairs.map(
      (pair) =>
        `- ${pair.label}: ${pair.foreground} on ${pair.background}, ${pair.kind} (${pair.evidence})`,
    ),
  ];
  if (draft.ignore.length > 0) {
    lines.push('', 'Ignored:', ...draft.ignore.map((e) => `- ${e.property}: ${e.reason}`));
  }
  lines.push(
    '',
    unclassified.length === 0
      ? 'Every colour property is in a pair or ignored.'
      : `Not classified: ${collapseFamilies(unclassified).join(', ')}. For each, add a pair where the components paint it (non-text for focus rings, icons and chart marks that carry meaning) or list it under ignore with the reason. check names any left over.`,
    '',
    'Then run:',
    '',
    `  ${command}`,
  );
  return { kind: 'pass', output: `${lines.join('\n')}\n` };
}
