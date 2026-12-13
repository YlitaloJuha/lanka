import { describe, expect, it } from 'vitest';
import { isOpen } from './licences.ts';

describe('the open-licence check', () => {
  it('passes open licences and expressions that leave an open choice', () => {
    for (const ok of ['MIT', 'Apache-2.0', 'LGPL-3.0-or-later', '(MPL-2.0 OR Apache-2.0)', 'MIT AND ISC', 'Apache-2.0 WITH LLVM-exception', '(MIT OR GPL-3.0-only)']) expect(isOpen(ok), ok).toBe(true);
  });

  it('refuses closed, unknown or malformed ones', () => {
    for (const no of ['UNLICENSED', 'SEE LICENSE IN LICENSE.md', 'Commercial', 'BUSL-1.1', 'SSPL-1.0', 'MIT AND BUSL-1.1', '(MIT', 'MIT OR', '', 'Unknown']) expect(isOpen(no), no).toBe(false);
  });
});
