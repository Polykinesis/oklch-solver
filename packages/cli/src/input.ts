/**
 * Colour strings in, `Oklch` out. The CLI boundary only.
 *
 * The library reads and emits OKLCH and nothing else. People arrive
 * with hex, so the conversion lives here, through culori, and never reaches the library.
 * Two forms are read: hex, and CSS `oklch()`. Nothing is ever written back as hex.
 *
 * This parses; it does not judge. Whether an out-of-gamut `oklch()` is acceptable is the
 * calling command's decision, because a foreground gets its chroma fitted by the solver
 * and a background does not.
 */
import type { Oklch } from '@polykinesis/oklch-solver';
import { clamp01 } from '@polykinesis/oklch-solver';
import { converter, parse } from 'culori';
import type { ConfigError, ParseResult } from './config.ts';

const toOklch = converter('oklch');

const EXPECTED = 'a hex colour like #2563eb, or oklch() like oklch(0.55 0.2 264)';

/**
 * `where` names the argument in errors, e.g. `<colour>` or `--against`, so a message
 * printed by `bin.ts` says which input was wrong without the command re-wrapping it.
 */
export function parseColor(input: string, where: string): ParseResult<Oklch> {
  // CSS colour syntax is case-insensitive; culori's parser is not.
  const text = input.trim().toLowerCase();
  const invalid = (hint?: string): ParseResult<Oklch> => {
    const error: ConfigError = { path: where, got: JSON.stringify(input), expected: EXPECTED };
    return { kind: 'invalid', errors: [hint === undefined ? error : { ...error, hint }] };
  };

  const isHex = text.startsWith('#');
  const isOklch = text.startsWith('oklch(');
  const parsed = parseOrUndefined(text);

  if (parsed === undefined || (!isHex && !isOklch)) {
    if (/^[0-9a-f]{3}([0-9a-f]{3})?$/.test(text)) {
      return invalid(
        `Hex needs a leading #, and quoting: '#${text}'. Unquoted, the shell reads # as a comment.`,
      );
    }
    if (parsed !== undefined) {
      return invalid('That is a valid CSS colour, but only hex and oklch() are read here.');
    }
    return invalid();
  }

  if (parsed.alpha !== undefined && parsed.alpha < 1) {
    return invalid(
      'Contrast against a translucent colour depends on what sits behind it. Give the opaque colour.',
    );
  }

  const { l, c, h } = toOklch(parsed);
  // `none` lightness parses to undefined at runtime, whatever culori's types say.
  if (!Number.isFinite(l) || !Number.isFinite(c)) {
    return invalid(
      'oklch() needs a numeric lightness and chroma. `none` only makes sense for hue.',
    );
  }

  // Achromatic colours have no hue; 0 is the library's convention. Lightness is clamped
  // because sRGB white converts to 1.0000000000000002, and nothing is lighter than white.
  const hue = h === undefined || !Number.isFinite(h) ? 0 : wrapHue(h);
  return { kind: 'valid', value: { l: clamp01(l), c: Math.max(0, c), h: hue } };
}

/**
 * culori 4.0.2's `parse` throws a TypeError on some malformed strings (`/0a`, `a(0a`)
 * instead of returning undefined. Unparseable input is a domain outcome here, so that
 * one failure mode is mapped to undefined. Found by the property test in input.test.ts.
 */
function parseOrUndefined(text: string): ReturnType<typeof parse> {
  try {
    return parse(text);
  } catch (error) {
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

/**
 * Into [0, 360) without touching a hue already there. `%` is exact in IEEE 754, but
 * adding 360 is not: `(1e-7 + 360) % 360` comes back as 1.0000000827e-7.
 */
function wrapHue(h: number): number {
  const wrapped = h % 360;
  if (wrapped >= 0) return wrapped;
  const shifted = wrapped + 360;
  return shifted >= 360 ? 0 : shifted;
}
