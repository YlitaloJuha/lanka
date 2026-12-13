// The Rust engine's copies of what packages/core defines (apps/engine-rs/assets): the library's guides, the plugin's texts and
// the canvas templates. A change in core fails here until `node scripts/engine-assets.ts` writes them again.

import { describe, expect, it } from 'vitest';
import { engineAssets, readAssets } from './engine-assets.ts';

describe("the Rust engine's assets", () => {
  it('match what core makes', () => {
    const kept = readAssets();
    for (const [name, text] of Object.entries(engineAssets())) expect(kept[name], `${name}: run \`node scripts/engine-assets.ts\``).toBe(text);
  });
});
