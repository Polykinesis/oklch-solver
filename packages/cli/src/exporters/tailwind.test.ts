import { buildTokens, defaultConfig } from '@polykinesis/oklch-solver';
import { describe, expect, it } from 'vitest';
import { toTailwind } from './tailwind.ts';

const light = buildTokens(defaultConfig, 'light');
const dark = buildTokens(defaultConfig, 'dark');

describe('toTailwind', () => {
  it('binds every token to its custom property', () => {
    const css = toTailwind(light);
    for (const name of light.tokens.keys()) {
      expect(css).toContain(`  --color-${name}: var(--${name});\n`);
    }
    expect(css.match(/--color-/g)).toHaveLength(light.tokens.size);
  });

  it('holds no colour values, only references', () => {
    expect(toTailwind(light)).not.toMatch(/oklch\(|#[0-9a-f]{3,8}\b|rgb\(/i);
  });

  it('uses @theme inline, so a data-theme switch reaches the utilities', () => {
    expect(toTailwind(light)).toMatch(/\n@theme inline \{\n/);
  });

  it('is the same for either mode', () => {
    expect(toTailwind(dark)).toBe(toTailwind(light));
  });

  it('says it needs tokens.css', () => {
    expect(toTailwind(light)).toMatch(/Import tokens\.css as well/);
  });
});
