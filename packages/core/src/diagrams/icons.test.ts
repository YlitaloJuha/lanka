import { describe, expect, it } from 'vitest';
import { iconNamesIn, iconsByPack, isCanvasPicture, pictureFrames } from './icons.ts';

describe('icons', () => {
  it('finds the icons a flowchart uses', () => {
    const flow = 'flowchart LR\n  A@{ icon: "logos:aws-lambda", label: "Fn" } --> B@{ icon: "mdi:database" }\n  C@{ icon: "fa:user" }\n  D@{ icon: "bad name" }';
    expect(iconNamesIn(flow)).toEqual(['logos:aws-lambda', 'mdi:database', 'fa:user']);
    expect([...iconsByPack(['logos:aws', 'mdi:x', 'logos:y'])]).toEqual([
      ['logos', ['aws', 'y']],
      ['mdi', ['x']],
    ]);
  });

  it('reads the frames picture shapes ask for', () => {
    const code = 'flowchart LR\n  A@{ img: "files/a.png", form: circle } --> B@{ img: "files/b.png" }\n  C@{ icon: "mdi:x", form: square }';
    expect([...pictureFrames(code)]).toEqual([['A', 'circle']]);
  });

  it('accepts only canvas pictures', () => {
    expect(isCanvasPicture('files/logo.png')).toBe(true);
    expect(isCanvasPicture('files/a/../b.png')).toBe(false);
    expect(isCanvasPicture('https://example.com/a.png')).toBe(false);
    expect(isCanvasPicture('files/notes.md')).toBe(false);
  });
});
