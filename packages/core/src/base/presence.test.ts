import { describe, expect, it } from 'vitest';
import { PERSON_COLORS, colorFor } from './presence.ts';

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

describe('people’s colours', () => {
  it('keep white initials readable, whoever you are', () => {
    for (const c of PERSON_COLORS) expect(1.05 / (luminance(c) + 0.05), c).toBeGreaterThanOrEqual(4.5);
  });

  it('stay the same for one person, and spread across people', () => {
    expect(colorFor('ann')).toBe(colorFor('ann'));
    expect(new Set(Array.from({ length: 100 }, (_, i) => colorFor(`person-${i}`))).size).toBeGreaterThan(5);
  });
});
