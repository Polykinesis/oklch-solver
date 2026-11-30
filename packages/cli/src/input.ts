/**
 * Colour strings in, `Oklch` out. The CLI boundary only.
 *
 * The library reads and emits OKLCH and nothing else. People arrive
 * with hex, so the conversion lives here, through culori, and never reaches the library.
 * `parseColor` reads two forms, hex and CSS `oklch()`, for `fit`. `readCssColor` reads the
 * wider set a stylesheet the solver did not write may hold, for `check`, and `paintOver`
 * gives what a translucent one paints. Nothing is ever written back as hex.
 *
 * This parses; it does not judge. Whether an out-of-gamut `oklch()` is acceptable is the
 * calling command's decision, because a foreground gets its chroma fitted by the solver
 * and a background does not.
 */
import type { Oklch } from '@polykinesis/oklch-solver';
import { clamp01, fitColor, isInGamut } from '@polykinesis/oklch-solver';
import { converter, parse } from 'culori';
import type { ConfigError, ParseResult } from './config.ts';

const toOklch = converter('oklch');
const toRgb = converter('rgb');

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

export type CssColorRead =
  | { readonly kind: 'color'; readonly color: Oklch; readonly outOfGamut: boolean }
  /** `alpha` is in [0, 1). What it paints depends on what it sits on: see `paintOver`. */
  | {
      readonly kind: 'translucent';
      readonly color: Oklch;
      readonly alpha: number;
      readonly outOfGamut: boolean;
    }
  | { readonly kind: 'unreadable'; readonly reason: string };

/** Functions a value may hold that `check` reports rather than guesses at. */
const NOT_READ: readonly (readonly [RegExp, string])[] = [
  [/\blight-dark\(/, 'light-dark() picks a colour by color-scheme; give each theme its own value'],
  [/\bcolor-mix\(/, 'color-mix() is computed by the browser; check reads literal colours only'],
  [/\bcalc\(/, 'a calc() value is computed by the browser; check reads literal colours only'],
  [/\bvar\(/, 'a var() reference that was not resolved'],
];

/**
 * A colour as a stylesheet writes it: hex, `oklch()`, `rgb()` or `hsl()`. One with alpha
 * below 1 is read as translucent, with its alpha; the caller decides what it sits on.
 *
 * Anything else is unreadable with a reason, never guessed: named colours, the functions
 * above, an alpha of `none`, and bare channel lists such as `222 84% 5%`, which is how
 * Tailwind 3 and older shadcn themes store a colour for `hsl(var(--x))` to wrap. An
 * `oklch()` outside sRGB is read as written and flagged, since the browser clips it.
 * `rgb()` and `hsl()` channels outside their range are clamped, as the browser clamps them
 * when it parses the value, and a `none` channel among them counts as 0, as it renders.
 */
export function readCssColor(input: string): CssColorRead {
  const text = input.trim().toLowerCase();
  const unreadable = (reason: string): CssColorRead => ({ kind: 'unreadable', reason });

  for (const [pattern, reason] of NOT_READ) if (pattern.test(text)) return unreadable(reason);
  // culori reads `/ none` as no alpha, which is opaque; the browser renders it as 0.
  if (/\/\s*none\s*\)$/.test(text)) {
    return unreadable(
      'an alpha of none renders as 0, fully transparent; give the alpha as a number',
    );
  }
  if (/^-?[\d.]+(deg)?\s+[\d.]+%?\s+[\d.]+%?$/.test(text)) {
    return unreadable(
      'a bare channel list, as Tailwind 3 and older shadcn themes store colours; check reads complete colours such as hsl(222 84% 5%)',
    );
  }
  const form = /^(#|oklch\(|rgba?\(|hsla?\()/.exec(text);
  const parsed = parseOrUndefined(text);
  if (form === null) {
    return unreadable(
      parsed === undefined
        ? 'not a colour check can read'
        : 'only hex, oklch(), rgb() and hsl() are read; write this colour in one of those',
    );
  }
  if (parsed === undefined) {
    const opening = form[1] ?? '';
    return unreadable(`not a valid ${opening === '#' ? 'hex colour' : `${opening})`}`);
  }

  const opening = form[1] ?? '';
  const srgb = opening.startsWith('rgb') || opening.startsWith('hsl');
  const rgb = srgb ? toRgb(parsed) : undefined;
  const { l, c, h } = toOklch(
    rgb === undefined
      ? parsed
      : { mode: 'rgb', r: channel(rgb.r), g: channel(rgb.g), b: channel(rgb.b) },
  );
  if (!Number.isFinite(l) || !Number.isFinite(c))
    return unreadable('no numeric lightness or chroma');
  const color = asOklch(l, c, h);
  const outOfGamut = !isInGamut(color);
  return parsed.alpha !== undefined && parsed.alpha < 1
    ? { kind: 'translucent', color, alpha: Math.max(0, parsed.alpha), outOfGamut }
    : { kind: 'color', color, outOfGamut };
}

/**
 * A parsed colour as the library would emit it: on the lattice, chroma fitted to sRGB.
 * `fit` reports this as `before`, and `init --brand` writes it into the config, so a brand
 * read either way is the same colour to the last digit.
 */
export function asEmitted(color: Oklch): Oklch {
  return fitColor(color.l, color.c, color.h);
}

/** Keywords a colour parser accepts that paint nothing of their own. */
const NO_COLOUR_OF_ITS_OWN =
  /^(?:transparent|currentcolor|inherit|initial|unset|revert(?:-layer)?)$/;
const COLOUR_FUNCTION = /^(?:color-mix|light-dark|color|lab|lch|oklab|oklch|hwb|rgba?|hsla?)\(/;
const BARE_CHANNELS = /^-?[\d.]+(deg)?\s+[\d.]+%?\s+[\d.]+%?$/;

/** Whether the paren opened at `open` closes on the last character of `text`. */
function closesAtEnd(text: string, open: number): boolean {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return i === text.length - 1;
    }
  }
  return false;
}

/** A colour function that is the whole value, not one part of a shadow, gradient or list. */
function isColourFunction(text: string): boolean {
  const match = COLOUR_FUNCTION.exec(text);
  return match !== null && closesAtEnd(text, match[0].length - 1);
}

/**
 * Whether a value is a colour, whether or not `readCssColor` can grade it: what `check`
 * must account for. `color-mix()`, `light-dark()`, named colours and Tailwind 3's bare
 * channel lists are colours it cannot read; a length, a font or a `calc()` of either is
 * not a colour at all. Nor is a shadow or a gradient that holds one: the colour function
 * has to be the whole value.
 */
export function isColourText(input: string): boolean {
  const text = input.trim().toLowerCase();
  if (NO_COLOUR_OF_ITS_OWN.test(text)) return false;
  if (readCssColor(text).kind !== 'unreadable') return true;
  return isColourFunction(text) || BARE_CHANNELS.test(text) || parseOrUndefined(text) !== undefined;
}

/**
 * An sRGB channel as the browser holds it: clamped to [0, 1], and 0 for `none`, which
 * culori leaves undefined although its types say number.
 */
function channel(value: number): number {
  return Number.isFinite(value) ? clamp01(value) : 0;
}

/**
 * What the browser paints when `color` at `alpha` sits on an opaque `background`: each
 * gamma-encoded sRGB channel mixed by alpha, source-over, as browsers composite. A colour
 * outside sRGB is clipped first, as browsers clip it. A grey overlay, the common case,
 * paints the same whatever space a display composites in; a chromatic one may differ
 * slightly on a wide-gamut display.
 */
export function paintOver(color: Oklch, alpha: number, background: Oklch): Oklch {
  const top = toRgb({ mode: 'oklch', ...color });
  const under = toRgb({ mode: 'oklch', ...background });
  const mix = (a: number, b: number): number => clamp01(a) * alpha + clamp01(b) * (1 - alpha);
  const painted = toOklch({
    mode: 'rgb',
    r: mix(top.r, under.r),
    g: mix(top.g, under.g),
    b: mix(top.b, under.b),
  });
  return asOklch(painted.l, painted.c, painted.h);
}

/**
 * culori's oklch as the library's. Achromatic colours have no hue; 0 is the library's
 * convention. Lightness is clamped because sRGB white converts to 1.0000000000000002.
 */
function asOklch(l: number, c: number, h: number | undefined): Oklch {
  return {
    l: clamp01(l),
    c: Math.max(0, c),
    h: h === undefined || !Number.isFinite(h) ? 0 : wrapHue(h),
  };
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
