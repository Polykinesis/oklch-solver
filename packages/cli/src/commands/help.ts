/**
 * `oklch-solver help [command]`: one command's full page, or the list of pages.
 *
 * Free, and reads nothing the user names. Each page is `guides/<command>.md`, shipped in the
 * package beside `dist/`, so the text an agent reads belongs to the CLI it runs, at the same
 * pinned version. The skills reach buyers as one SKILL.md each and point here for their
 * reference text: the config's fields, the pairs format, how to read each report, and worked
 * examples whose output `cli.test.ts` checks against the CLI. Paid workflow text is not here;
 * it stays in the paid skill (ADR-0017).
 */
import { readFile } from 'node:fs/promises';
import type { Command, CommandOutcome } from './shared.ts';
import { COMMANDS, invalid } from './shared.ts';

/** Every command but `help` has a page. */
export type Topic = Exclude<Command, 'help'>;

/** One line per page. Keyed by command, so a new command fails to compile until it has one. */
const SUMMARIES: Readonly<Record<Topic, string>> = {
  init: 'The config init writes: every field, its range and units, and the errors that catch one.',
  solve: 'Solving a palette and reading its report, with a worked solve.',
  audit: 'Re-checking a tokens.css against its config, and that the stylesheet wires it in.',
  pairs: 'The pairs file check grades: its format, the themes, and which pairs to declare.',
  check: "Grading any stylesheet's colour pairs, and reading the report, with a worked check.",
  fit: 'Reading one colour, and its ratio against one background.',
};

/** The pages, in the order the commands are listed. */
export const TOPICS: readonly Topic[] = COMMANDS.filter((name): name is Topic => name !== 'help');

export function isTopic(name: string): name is Topic {
  return TOPICS.some((topic) => topic === name);
}

export interface HelpOptions {
  /** The page asked for, or undefined for the list. Anything that is not a topic exits 2. */
  readonly topic: string | undefined;
  readonly json: boolean;
}

export async function helpCommand(options: HelpOptions): Promise<CommandOutcome> {
  const { topic, json } = options;
  if (topic === undefined) return { kind: 'pass', output: json ? listJson() : listText() };
  // Looked up, never joined to a path: `help ../package` is just a topic that does not exist.
  if (!isTopic(topic)) {
    return invalid({
      path: '<command>',
      got: JSON.stringify(topic),
      expected: `one of ${TOPICS.join(', ')}`,
    });
  }
  const text = await readPage(topic);
  return {
    kind: 'pass',
    output: json ? `${JSON.stringify({ ok: true, topic, text }, null, 2)}\n` : text,
  };
}

/**
 * A page's text, exactly as shipped. `../../guides/` from both `src/commands/` and
 * `dist/commands/`, as `packageVersion` reads `../../package.json`. A missing page is a
 * packaging bug, not the user's to fix, so the read throws and the CLI exits 3.
 */
export function readPage(topic: Topic): Promise<string> {
  return readFile(new URL(`../../guides/${topic}.md`, import.meta.url), 'utf8');
}

function listText(): string {
  const width = Math.max(...TOPICS.map((topic) => topic.length));
  return [
    "oklch-solver help <command> prints a command's full page, as oklch-solver <command> --help does.",
    '',
    ...TOPICS.map((topic) => `  ${topic.padEnd(width)}  ${SUMMARIES[topic]}`),
    '',
  ].join('\n');
}

function listJson(): string {
  const topics = TOPICS.map((name) => ({ name, summary: SUMMARIES[name] }));
  return `${JSON.stringify({ ok: true, topics }, null, 2)}\n`;
}
