import { describe, expect, it } from 'vitest';
import { ARROW_TYPES } from '@lanka/core';
import { ARROW_ICONS, FLOW_ICON } from './arrowTypes.ts';

describe('arrow type icons', () => {
  // Lucide's per-icon modules export their elements outside their types: an update that drops them would leave arrows without symbols
  it('has the elements of every type icon and of Flow', () => {
    for (const icon of [FLOW_ICON, ...ARROW_TYPES.map((t) => ARROW_ICONS[t])]) {
      expect(icon?.node?.length).toBeGreaterThan(0);
      for (const [tag, attrs] of icon.node) expect(typeof tag === 'string' && typeof attrs === 'object').toBe(true);
    }
    expect(FLOW_ICON.name).toBe('arrow-right');
  });
});
