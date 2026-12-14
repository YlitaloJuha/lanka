import { describe, expect, it } from 'vitest';
import { checklist, leadingImage } from './note-visuals.ts';

describe('visual Markdown', () => {
  it('counts nested tasks on every page, skipping code and quoted instructions', () => {
    expect(checklist(['- [x] A\n  - [ ] B\n\n> - [ ] Leave this out', '1. [X] C\n\n```\n- [ ] D\n```'])).toEqual({ done: 2, total: 3 });
    expect(checklist(['[x] Text, `- [ ] inline` and [ ](link)'])).toEqual({ done: 0, total: 0 });
  });

  it('requires an explicit, standalone image for a cover', () => {
    expect(leadingImage('![cover: Peak](files/peak(1).png)')).toEqual({ marker: 'cover: ', alt: 'Peak', url: 'files/peak(1).png' });
    expect(leadingImage('![Peak](files/peak.png)')?.marker).toBe('');
    expect(leadingImage('![cover: Peak](p.png) after')).toBeUndefined();
    expect(leadingImage('![cover: Peak](p.png) ![Next](n.png)')).toBeUndefined();
    expect(leadingImage('![cover: Peak](p.png')).toBeUndefined();
  });
});
