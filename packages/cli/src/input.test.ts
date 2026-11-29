import { isInGamut } from '@polykinesis/oklch-solver';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ConfigError } from './config.ts';
import { parseColor, readCssColor } from './input.ts';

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
    if (read.kind === 'unreadable') return expect.fail(`${text}: ${read.reason}`);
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
    ['#2563eb80', /translucent/],
    ['rgb(0 0 0 / 50%)', /translucent/],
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
  ])('reports %s as unreadable, with a reason', (text, reason) => {
    const read = readCssColor(text);
    expect(read.kind).toBe('unreadable');
    if (read.kind === 'unreadable') expect(read.reason).toMatch(reason);
  });

  it('never throws, whatever the text', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(['color', 'unreadable']).toContain(readCssColor(text).kind);
      }),
      { numRuns: 500 },
    );
  });
});
