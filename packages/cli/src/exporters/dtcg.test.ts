import { buildTokens, defaultConfig, formatOklch } from '@polykinesis/oklch-solver';
import { describe, expect, it } from 'vitest';
import { dtcgFileName, serialiseDtcg, toDtcg } from './dtcg.ts';
import type { DtcgColorToken } from './dtcg.ts';

const light = buildTokens(defaultConfig, 'light');
const dark = buildTokens(defaultConfig, 'dark');

function tokenAt(doc: ReturnType<typeof toDtcg>, name: string): DtcgColorToken {
  const entry = doc[name];
  if (entry === undefined || typeof entry === 'string') return expect.fail(`no token ${name}`);
  return entry;
}

describe('toDtcg', () => {
  it.each([light, dark])('has one colour token per emitted token ($mode)', (set) => {
    const doc = toDtcg(set);
    const names = Object.keys(doc).filter((key) => !key.startsWith('$'));
    expect(names).toEqual([...set.tokens.keys()]);
  });

  it.each([light, dark])('round-trips every value to the emitted string ($mode)', (set) => {
    const doc = toDtcg(set);
    for (const token of set.tokens.values()) {
      const [l, c, h] = tokenAt(doc, token.name).$value.components;
      expect(formatOklch({ l, c, h })).toBe(token.css);
    }
  });

  it('matches the 2025.10 colour shape, with no hex and no alpha', () => {
    expect(tokenAt(toDtcg(light), 'surface-0')).toEqual({
      $type: 'color',
      $value: { colorSpace: 'oklch', components: [0.978, 0.004, 265] },
    });
  });

  it('keeps every component in the ranges the spec gives', () => {
    for (const set of [light, dark]) {
      const doc = toDtcg(set);
      for (const name of set.tokens.keys()) {
        const [l, c, h] = tokenAt(doc, name).$value.components;
        expect(l).toBeGreaterThanOrEqual(0);
        expect(l).toBeLessThanOrEqual(1);
        expect(c).toBeGreaterThanOrEqual(0);
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBeLessThan(360);
      }
    }
  });

  it('names its mode in the description and the file name', () => {
    expect(toDtcg(dark).$description).toMatch(/dark theme/);
    expect(dtcgFileName('dark')).toBe('dark.tokens.json');
  });

  it('serialises as indented JSON with a trailing newline', () => {
    const text = serialiseDtcg(light);
    expect(JSON.parse(text)).toEqual(toDtcg(light));
    expect(text.endsWith('}\n')).toBe(true);
  });
});
