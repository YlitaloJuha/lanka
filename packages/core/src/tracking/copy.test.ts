import { describe, expect, it } from 'vitest';
import { copyTitle } from './copy.ts';

describe('a fresh copy', () => {
  it('titles a copy', () => {
    expect(copyTitle('Spec')).toBe('Copy of Spec');
    expect(copyTitle('x'.repeat(300)).length).toBe(200);
  });
});
