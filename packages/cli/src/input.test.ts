import { isInGamut } from '@polykinesis/oklch-solver';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ConfigError } from './config.ts';
import { isColourText, paintOver, parseColor, readCssColor } from './input.ts';

function valueOf(input: string) {
  const result = parseColor(input, '<colour>');
  if (result.kind === 'invalid') {
    return expect.fail(`expected valid, got ${JSON.stringify(result.errors)}`);
  }
  return result.value;
}

function errorOf(input: string): ConfigError {
  const result = parseColor(input, '--against');
  if (result.kind === 'valid') return expect.fail(`expected invalid: ${input}`);
  expect(result.errors).toHaveLength(1);
  const [error] = result.errors;
  if (error === undefined) return expect.fail('no error');
  return error;
}

const byte = fc.integer({ min: 0, max: 255 });
const hex6 = fc
  .tuple(byte, byte, byte)
  .map(([r, g, b]) => `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`);

describe('hex', () => {
  it('reads the sRGB extremes exactly', () => {
    expect(valueOf('#ffffff')).toEqual({ l: 1, c: 0, h: 0 });
    expect(valueOf('#fff')).toEqual({ l: 1, c: 0, h: 0 });
    expect(valueOf('#000000')).toEqual({ l: 0, c: 0, h: 0 });
  });

  it('reads a known colour', () => {
    const { l, c, h } = valueOf('#2563eb');
    expect(l).toBeCloseTo(0.5461, 4);
    expect(c).toBeCloseTo(0.2152, 4);
    expect(h).toBeCloseTo(262.88, 2);
  });

  it('lands every hex colour inside the gamut by the library’s own measure', () => {
    // culori converts; the library judges. A background read from hex must not be one
    // the library considers unrenderable, or `fit` would grade against a colour no
    // screen shows.
    fc.assert(
      fc.property(hex6, (hex) => {
        const color = valueOf(hex);
        expect(isInGamut(color)).toBe(true);
        expect(color.l).toBeGreaterThanOrEqual(0);
        expect(color.l).toBeLessThanOrEqual(1);
        expect(color.c).toBeGreaterThanOrEqual(0);
        expect(color.h).toBeGreaterThanOrEqual(0);
        expect(color.h).toBeLessThan(360);
      }),
    );
  });

  it('ignores case and surrounding whitespace', () => {
    fc.assert(
      fc.property(hex6, (hex) => {
        expect(valueOf(`  ${hex.toUpperCase()}\n`)).toEqual(valueOf(hex));
      }),
    );
  });

  it('accepts an alpha of exactly 1', () => {
    expect(valueOf('#ffff')).toEqual(valueOf('#fff'));
    expect(valueOf('#2563ebff')).toEqual(valueOf('#2563eb'));
  });
});

describe('oklch()', () => {
  it('reads components as written', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 0.4, noNaN: true }),
        fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
        (l, c, h) => {
          // -0 prints as "0" and parses back as +0, which toEqual would tell apart.
          expect(valueOf(`oklch(${String(l)} ${String(c)} ${String(h)})`)).toEqual({
            l: l + 0,
            c: c + 0,
            h: h + 0,
          });
        },
      ),
    );
  });

  it('reads percentage lightness and is case-insensitive', () => {
    expect(valueOf('OKLCH(55% 0.2 264)')).toEqual({ l: 0.55, c: 0.2, h: 264 });
  });

  it('wraps hue into 0..360', () => {
    expect(valueOf('oklch(0.5 0.1 400)').h).toBe(40);
    expect(valueOf('oklch(0.5 0.1 -20)').h).toBe(340);
    expect(valueOf('oklch(0.5 0.1 720)').h).toBe(0);
    // A negative hue too small to survive adding 360 must still land below 360.
    expect(valueOf('oklch(0.5 0.1 -1e-20)').h).toBe(0);
  });

  it('treats a missing hue as 0', () => {
    expect(valueOf('oklch(0.5 0 none)')).toEqual({ l: 0.5, c: 0, h: 0 });
  });

  it('does not judge gamut; that belongs to the command', () => {
    const color = valueOf('oklch(0.5 0.4 254)');
    expect(color).toEqual({ l: 0.5, c: 0.4, h: 254 });
    expect(isInGamut(color)).toBe(false);
  });
});

describe('rejections', () => {
  it('names the argument and repeats the input verbatim', () => {
    expect(errorOf('#zzz')).toEqual({
      path: '--against',
      got: '"#zzz"',
      expected: 'a hex colour like #2563eb, or oklch() like oklch(0.55 0.2 264)',
    });
  });

  it.each(['#2563eb80', '#fff8', 'oklch(0.5 0.1 20 / 0.5)'])('rejects translucent %s', (input) => {
    expect(errorOf(input).hint).toMatch(/translucent/);
  });

  it('tells a bare hex to add # and quote it', () => {
    expect(errorOf('2563eb').hint).toMatch(/'#2563eb'.*comment/);
    expect(errorOf('fff').hint).toMatch(/'#fff'/);
  });

  it.each(['red', 'rgb(37 99 235)', 'hsl(220 80% 50%)'])(
    'explains that %s is valid CSS but not read here',
    (input) => {
      expect(errorOf(input).hint).toMatch(/only hex and oklch\(\)/);
    },
  );

  it('rejects none lightness', () => {
    expect(errorOf('oklch(none 0.1 20)').hint).toMatch(/none/);
  });

  it.each(['/0a', 'a(0a', 'oklch(/0a'])('reports %s as invalid where culori throws', (input) => {
    expect(errorOf(input).hint).toBeUndefined();
  });

  it('never throws, whatever the string', () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        const result = parseColor(input, '<colour>');
        if (result.kind === 'valid') {
          expect(Number.isFinite(result.value.l)).toBe(true);
          expect(Number.isFinite(result.value.c)).toBe(true);
          expect(Number.isFinite(result.value.h)).toBe(true);
        }
      }),
    );
  });
});

describe('readCssColor', () => {
  const colorOf = (text: string) => {
    const read = readCssColor(text);
    if (read.kind !== 'color') return expect.fail(`${text}: ${read.kind}`);
    return read;
  };

  it('reads hex, oklch(), rgb() and hsl() to the same colour where they agree', () => {
    const hex = colorOf('#2563EB').color;
    for (const text of ['rgb(37 99 235)', 'rgb(37, 99, 235)', 'rgba(37, 99, 235, 1)']) {
      const color = colorOf(text).color;
      expect(color.l).toBeCloseTo(hex.l, 10);
      expect(color.c).toBeCloseTo(hex.c, 10);
      expect(color.h).toBeCloseTo(hex.h, 8);
    }
    expect(colorOf('hsl(0 0% 100%)').color.l).toBeCloseTo(1, 10);
    expect(colorOf('oklch(0.55 0.2 264)').color).toEqual({ l: 0.55, c: 0.2, h: 264 });
  });

  it('reads an oklch() outside sRGB as written, and flags it', () => {
    expect(colorOf('oklch(0.9 0.35 150)')).toMatchObject({ outOfGamut: true });
    expect(colorOf('#ff0000')).toMatchObject({ outOfGamut: false });
  });

  it.each([
    ['rgb(300 -5 0)', 'rgb(255 0 0)'],
    ['rgb(120% 50% 50%)', 'rgb(100% 50% 50%)'],
    ['hsl(0 150% 50%)', 'rgb(255 0 0)'],
    ['hsl(0 100% 120%)', 'rgb(255 255 255)'],
    ['rgb(none 0 0)', 'rgb(0 0 0)'],
  ])('clamps %s to %s, as the browser parses it', (text, clamped) => {
    const read = colorOf(text);
    const expected = colorOf(clamped).color;
    expect(read.outOfGamut).toBe(false);
    expect(read.color.l).toBeCloseTo(expected.l, 10);
    expect(read.color.c).toBeCloseTo(expected.c, 10);
    if (expected.c > 1e-6) expect(read.color.h).toBeCloseTo(expected.h, 8);
  });

  it.each([
    ['#2563eb80', 128 / 255],
    ['rgb(0 0 0 / 50%)', 0.5],
    ['oklch(1 0 0 / 15%)', 0.15],
    ['hsl(0 0% 100% / 0)', 0],
  ])('reads %s as translucent, with its alpha', (text, alpha) => {
    const read = readCssColor(text);
    if (read.kind !== 'translucent') return expect.fail(read.kind);
    expect(read.alpha).toBeCloseTo(alpha, 10);
  });

  it.each([
    ['red', /only hex, oklch\(\), rgb\(\) and hsl\(\)/],
    ['transparent', /translucent|only hex/],
    ['currentColor', /not a colour/],
    ['222 84% 5%', /bare channel list/],
    ['222.2 47.4% 11.2%', /bare channel list/],
    ['light-dark(#fff, #000)', /light-dark\(\)/],
    ['color-mix(in oklab, #fff 50%, #000)', /color-mix\(\)/],
    ['rgb(calc(10 * 2) 0 0)', /calc\(\)/],
    ['var(--x)', /var\(\)/],
    ['#ggg', /not a valid hex/],
    ['lab(50% 20 30)', /only hex/],
    ['rgb(0 0 0 / none)', /alpha of none renders as 0/],
    ['oklch(0.5 0.1 200 / none)', /alpha of none renders as 0/],
    ['hsl(0 0% 50% / NONE )', /alpha of none renders as 0/],
  ])('reports %s as unreadable, with a reason', (text, reason) => {
    const read = readCssColor(text);
    expect(read.kind).toBe('unreadable');
    if (read.kind === 'unreadable') expect(read.reason).toMatch(reason);
  });

  it('never throws, whatever the text', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(['color', 'translucent', 'unreadable']).toContain(readCssColor(text).kind);
      }),
      { numRuns: 500 },
    );
  });
});

describe('paintOver', () => {
  const black = { l: 0, c: 0, h: 0 };
  const white = { l: 1, c: 0, h: 0 };
  const opaque = (text: string) => {
    const read = readCssColor(text);
    if (read.kind !== 'color') return expect.fail(read.kind);
    return read.color;
  };

  it('mixes gamma-encoded sRGB by alpha, as browsers composite', () => {
    // Half black on white paints sRGB 50% grey, not the 50% of linear light.
    const painted = paintOver(black, 0.5, white);
    const grey = opaque('rgb(50% 50% 50%)');
    expect(painted.l).toBeCloseTo(grey.l, 10);
    expect(painted.c).toBeCloseTo(0, 10);
    // A shadcn-style dark border: white at 15% on #0a0a0a.
    const channel = `${String((0.15 + (0.85 * 10) / 255) * 100)}%`;
    const expected = opaque(`rgb(${channel} ${channel} ${channel})`);
    expect(paintOver(white, 0.15, opaque('#0a0a0a')).l).toBeCloseTo(expected.l, 10);
  });

  it('paints the background at alpha 0 and the colour at alpha 1', () => {
    const blue = opaque('#2563eb');
    const bg = opaque('#f6f8fa');
    const under = paintOver(blue, 0, bg);
    const over = paintOver(blue, 1, bg);
    for (const [got, want] of [
      [under, bg],
      [over, blue],
    ] as const) {
      expect(got.l).toBeCloseTo(want.l, 10);
      expect(got.c).toBeCloseTo(want.c, 10);
      expect(got.h).toBeCloseTo(want.h, 6);
    }
  });

  it('clips a colour outside sRGB before mixing, and paints inside sRGB', () => {
    const wide = { l: 0.9, c: 0.35, h: 150 };
    expect(isInGamut(paintOver(wide, 0.5, white))).toBe(true);
  });
});

describe('isColourText', () => {
  it('counts a colour function only when it is the whole value', () => {
    for (const colour of [
      'color-mix(in oklch, var(--a) 40%, white)',
      'light-dark(#fff, #000)',
      'hsl(0 0% 0% / 0.1)',
      'oklch(0.5 0.1 250 / calc(0.5 * 1))',
    ]) {
      expect(isColourText(colour), colour).toBe(true);
    }
  });

  it('does not count a shadow, a gradient or a list that holds a colour', () => {
    for (const notColour of [
      '0 1px 3px 0px hsl(0 0% 0% / 0.1)',
      '0 1px 3px 0px hsl(0 0% 0% / 0.1), 0 1px 2px -1px hsl(0 0% 0% / 0.1)',
      'oklch(0 0 0 / 0.1) 0 1px 2px',
      'linear-gradient(to right, oklch(0.5 0.1 250), white)',
      'hsl(0 0% 0%), hsl(0 0% 100%)',
    ]) {
      expect(isColourText(notColour), notColour).toBe(false);
    }
  });

  it('keeps bare channels, hex and named colours, and drops keywords that paint nothing', () => {
    expect(isColourText('222.2 84% 4.9%')).toBe(true);
    expect(isColourText('#2563eb')).toBe(true);
    expect(isColourText('rebeccapurple')).toBe(true);
    expect(isColourText('transparent')).toBe(false);
    expect(isColourText('0.5rem')).toBe(false);
  });
});
