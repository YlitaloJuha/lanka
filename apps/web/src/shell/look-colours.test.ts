import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOOK_PARTS, LOOK_PATTERNS, LOOK_SURFACES, cleanLook, type LookChoices } from '@lanka/core';
import { CORNER_GLOW, glowColour, glowLayers } from './look-colours.ts';
import { OPACITY_RANGE, type LookGlow } from '@lanka/core';
import { ACCENTS, CANVAS_PATTERNS, COOL, FRAME_GLOW, FRAME_MUTED, FROST_OPACITY, LANKA_ACCENT, LOOK_TOKENS, PART_DERIVED, PART_SCOPES, SURFACES, accentTokens, contrast, isHexColour, partRules, partTokens, patternInk, toneFrom, type Tokens } from './look-colours.ts';

// The surfaces of Lanka's own tone that an accent can sit on, from styles.css
const LIGHT = ['#ffffff', '#f4f6f9', '#eef1f5'];
const DARK = ['#0a0a0b', '#000000', '#0d0d0e'];

/** Colours from all over: every hue at several saturations and lightnesses, plus greys and the extremes. */
const SWEEP = (() => {
  const out = ['#000000', '#ffffff', '#808080', '#ffff00', '#00ffff', '#ff00ff', '#010101', '#fefefe'];
  for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51) out.push(`#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`);
  return out;
})();

describe('accentTokens', () => {
  it('keeps any colour readable: as text on every surface, and behind white text', () => {
    for (const hex of SWEEP) {
      const t = accentTokens(hex);
      const [lightText, darkText] = t['--accent']!;
      const [lightFill, darkFill] = t['--accent-fill']!;
      for (const s of LIGHT) expect(contrast(lightText, s), `${hex} on ${s}`).toBeGreaterThanOrEqual(4.5);
      for (const s of DARK) expect(contrast(darkText, s), `${hex} on ${s}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(lightFill, '#ffffff'), hex).toBeGreaterThanOrEqual(4.5);
      expect(contrast(darkFill, '#ffffff'), hex).toBeGreaterThanOrEqual(4.5);
      // Hover shades: never less readable behind white text
      for (const v of t['--accent-fill-strong']!) expect(contrast(v, '#ffffff'), hex).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps text on the frame and on its own tint readable, on every tone', () => {
    const mix = (colour: string, over: string, part: number) => {
      const c = [1, 3, 5].map((i) => Math.round(parseInt(colour.slice(i, i + 2), 16) * part + parseInt(over.slice(i, i + 2), 16) * (1 - part)));
      return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    };
    const FRAMES = [['#e4e8ee', '#000000'], ...SURFACES.slice(1).map((s) => s.tone['--frame-bg']!)] as (readonly [string, string])[];
    const CARDS = [['#ffffff', '#0d0d0e'], ...SURFACES.slice(1).map((s) => s.tone['--elevated']!)] as (readonly [string, string])[];
    // Each tone with accents from all over, and Lanka's own tone
    const tones: (Tokens | undefined)[] = [undefined, ...SURFACES.slice(1).map((s) => s.tone)];
    for (const tone of tones) {
      const frame = tone?.['--frame-bg'] ?? FRAMES[0]!;
      const card = tone?.['--elevated'] ?? CARDS[0]!;
      for (const hex of SWEEP) {
        const t = accentTokens(hex, tone);
        for (const side of [0, 1] as const) {
          const strong = t['--accent-strong']![side];
          expect(contrast(strong, frame[side]), `${hex} on frame ${frame[side]}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(strong, mix(t['--accent']![side], card[side], 0.12)), `${hex} on its tint over ${card[side]}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    // Lanka's own, from styles.css: blue on every frame and tint
    for (const frame of FRAMES) {
      expect(contrast('#1743bb', frame[0])).toBeGreaterThanOrEqual(4.5);
      expect(contrast('#86b2ff', frame[1])).toBeGreaterThanOrEqual(4.5);
    }
    for (const card of CARDS) {
      expect(contrast('#1743bb', mix('#1f57e0', card[0], 0.12))).toBeGreaterThanOrEqual(4.5);
      expect(contrast('#86b2ff', mix('#4c8dff', card[1], 0.12))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('leaves a colour alone when it is readable already', () => {
    const [light] = accentTokens('#1F57E0')['--accent']!;
    expect(light).toBe('#1f57e0');
    for (const a of ACCENTS) expect(accentTokens(a.hex)['--accent-fill']![0]).toBe(a.hex);
  });

  it('reads only real colours', () => {
    expect(isHexColour('#1f57e0')).toBe(true);
    for (const bad of ['1f57e0', '#1f5', '#1f57e0;color:red', 'red', '', undefined, 42]) expect(isHexColour(bad)).toBe(false);
  });
});

describe('surface tones', () => {
  const TEXT = ['--fg', '--fg-2', '--muted', '--faint'];
  const SURFACE = ['--bg', '--sidebar', '--panel', '--elevated', '--island'];

  // Every tone of ours, and your own from colours all over the wheel
  const OWN = ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#000000', '#ffffff', '#808080'].map((hex) => ({ label: `From ${hex}`, tone: toneFrom(hex) }));
  for (const s of [...SURFACES, ...OWN, { label: 'Default', tone: COOL }]) {
    if (!Object.keys(s.tone).length) continue;
    for (const side of [0, 1] as const) {
      const value = (k: string) => s.tone[k]![side];
      const name = `${s.label} ${side ? 'dark' : 'light'}`;

      it(`${name}: text is readable on every surface`, () => {
        for (const text of TEXT) for (const surface of SURFACE) expect(contrast(value(text), value(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      });

      it(`${name}: text on the frame, and the frame apart from the islands`, () => {
        for (const text of ['--fg', '--fg-2', '--muted']) expect(contrast(value(text), value('--frame-bg')), text).toBeGreaterThanOrEqual(4.5);
        // Black's frame is black too: a line draws its islands (shell.css)
        expect(contrast(value(side && s.tone === COOL ? '--line' : '--frame-bg'), value('--island'))).toBeGreaterThanOrEqual(1.2);
      });
    }
  }

  it('sets the same tokens in every tone, and an accent sets its own', () => {
    const [, neutral, ...others] = SURFACES;
    for (const s of others) expect(Object.keys(s.tone).sort()).toEqual(Object.keys(neutral.tone).sort());
    expect(Object.keys(toneFrom('#336699')).sort()).toEqual(Object.keys(neutral.tone).sort());
    expect(new Set(LOOK_TOKENS).size).toBe(LOOK_TOKENS.length);
    expect(LOOK_TOKENS).toContain('--accent-fill');
    expect(LOOK_TOKENS).toContain('--frame-bg');
  });

  it('an accent stays readable on the other tones too', () => {
    for (const a of ACCENTS) {
      for (const s of SURFACES.slice(1)) {
        const [lightText, darkText] = accentTokens(a.hex, s.tone)['--accent']!;
        for (const k of ['--bg', '--sidebar', '--panel', '--elevated']) {
          const [light, dark] = s.tone[k]!;
          expect(contrast(lightText, light), `${a.label} on ${s.label} ${k}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(darkText, dark), `${a.label} on ${s.label} ${k}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});

describe('a colour per part', () => {
  const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const rootToken = (name: string) => styles.match(new RegExp(`^  ${name}: ([^;]+);`, 'm'))?.[1];

  it('Lanka’s own values are the ones in styles.css', () => {
    for (const [k, [light, dark]] of Object.entries({ ...COOL, ...LANKA_ACCENT })) expect(rootToken(k), k).toBe(`light-dark(${light}, ${dark})`);
    expect(Object.keys(COOL).sort()).toEqual(Object.keys(SURFACES[1].tone).sort());
  });

  it('works out again every token styles.css makes from a surface or text token', () => {
    for (const [k, v] of Object.entries(PART_DERIVED)) expect(rootToken(k), k).toBe(v);
    const made = [...styles.slice(0, styles.indexOf('\n}\n')).matchAll(/^  (--[\w-]+): ([^;]+);/gm)].filter(([, , v]) => /var\(--(accent|panel|fg|fg-2|muted|faint|bg|elevated|island|line|line-strong|hover|active|sidebar)\)/.test(v!));
    expect(made.map((m) => m[1]).filter((k) => !PART_DERIVED[k!] && k !== '--app-bg')).toEqual([]);
  });

  it('knows the same surfaces and patterns as the server', () => {
    expect(SURFACES.map((s) => s.id)).toEqual([...LOOK_SURFACES]);
    expect(CANVAS_PATTERNS.map((p) => p.id)).toEqual([...LOOK_PATTERNS]);
  });

  // Every hue at several saturations, and greys and the extremes: what a tone is made from
  const WHEEL = (() => {
    const out = ['#000000', '#ffffff', '#808080'];
    const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
    for (let h = 0; h < 360; h += 15) {
      for (const c of [0.3, 0.7, 1]) {
        const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
        const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
        out.push(hex(r * 255, g * 255, b * 255));
      }
    }
    return out;
  })();
  const CHOICES = [...SURFACES.map((s) => s.id), ...WHEEL];
  const SOME_ACCENTS = [undefined, ...ACCENTS.map((a) => a.hex), '#ffff00', '#00ffff', '#000000', '#ffffff'];
  /** What each part paints on, beyond what text sits on everywhere. */
  const GROUNDS: Record<(typeof LOOK_PARTS)[number], string[]> = {
    canvas: ['--bg', '--elevated', '--panel'],
    notes: ['--panel', '--elevated', '--bg'],
    windows: ['--island', '--panel', '--elevated', '--bg'],
    frame: ['--frame-bg'],
  };
  const TEXT = { canvas: ['--fg', '--fg-2', '--muted', '--faint'], notes: ['--fg', '--fg-2', '--muted', '--faint'], windows: ['--fg', '--fg-2', '--muted', '--faint'], frame: ['--fg', '--fg-2', '--muted'] };

  for (const part of LOOK_PARTS) {
    for (const side of [0, 1] as const) {
      const name = `${part}, ${side ? 'dark' : 'light'}`;

      it(`${name}: text stays readable, on any colour from the whole wheel`, () => {
        for (const value of CHOICES) {
          const t = partTokens({ parts: { [part]: value } }, part);
          for (const text of TEXT[part]) for (const ground of GROUNDS[part]) expect(contrast(t[text]![side], t[ground]![side]), `${text} on ${ground}, ${value}`).toBeGreaterThanOrEqual(4.5);
          for (const text of ['--fg', '--fg-2']) for (const ground of ['--hover', '--active']) expect(contrast(t[text]![side], t[ground]![side]), `${text} on ${ground}, ${value}`).toBeGreaterThanOrEqual(4.5);
        }
      });

      it(`${name}: the accent stays readable on it too`, () => {
        const mix = (colour: string, under: string, share: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(colour.slice(i, i + 2), 16) * share + parseInt(under.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
        for (const value of CHOICES) {
          for (const accent of SOME_ACCENTS) {
            const t = partTokens({ accent, parts: { [part]: value } }, part);
            const at = `${accent ?? 'Lanka blue'} on ${value}`;
            const grounds = part === 'frame' ? [] : part === 'notes' || part === 'canvas' ? ['--panel', '--elevated', '--bg', '--sidebar'] : ['--island', '--panel', '--elevated', '--bg', '--sidebar'];
            for (const ground of grounds) expect(contrast(t['--accent']![side], t[ground]![side]), `${at}, ${ground}`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(t['--accent-strong']![side], t['--frame-bg']![side]), `${at}, strong on the frame`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(t['--warning-strong']![side], t['--frame-bg']![side]), `${at}, warning on the frame`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(t['--accent-strong']![side], mix(t['--accent']![side], t['--elevated']![side], 0.12)), `${at}, strong on its tint`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(t['--accent-fill']![side], '#ffffff'), `${at}, behind white`).toBeGreaterThanOrEqual(4.5);
          }
        }
      });
    }
  }

  it('a part in a colour shows it: its ground differs from a plain one, and from the gentle surface of that colour', () => {
    for (const id of ['warm', 'ocean', 'forest', 'clay', 'rose', 'plum'] as const) {
      const gentle = SURFACES.find((s) => s.id === id)!.tone;
      const shown = partTokens({ parts: { notes: id } }, 'notes');
      expect(contrast(shown['--panel']![0], '#ffffff'), id).toBeGreaterThan(1.1);
      expect(shown['--panel']![0]).not.toBe(gentle['--panel']![0]);
      expect(shown['--panel']![1]).not.toBe(gentle['--panel']![1]);
    }
    expect(partTokens({ parts: { notes: 'cool' } }, 'notes')['--panel']).toEqual(COOL['--panel']);
    expect(partTokens({ parts: { notes: 'neutral' } }, 'notes')['--panel']).toEqual(SURFACES[1].tone['--panel']);
  });

  it('keeps the frame apart from the windows when both take one colour: 1.2:1', () => {
    const tones = [COOL, ...SURFACES.slice(1).map((s) => s.tone)];
    const parts = CHOICES.map((value) => ({ frame: partTokens({ parts: { frame: value } }, 'frame'), windows: partTokens({ parts: { windows: value } }, 'windows') }));
    for (const side of [0, 1] as const) {
      for (const { frame, windows } of [...tones.map((tone) => ({ frame: tone, windows: tone })), ...parts]) {
        const island = windows['--island']![side];
        const background = frame['--frame-bg']![side];
        const edge = side === 1 && background === island ? windows['--line']![side] : background;
        expect(contrast(edge, island)).toBeGreaterThanOrEqual(1.2);
      }
    }
  });

  it('a part without a colour takes the surfaces chosen; Lanka’s own keeps Lanka’s blue exactly', () => {
    expect(partTokens({ surfaces: 'warm', parts: { canvas: 'ocean' } }, 'notes')['--panel']).toEqual(SURFACES.find((s) => s.id === 'warm')!.tone['--panel']);
    expect(partTokens({ tint: '#336633', parts: { canvas: 'ocean' } }, 'frame')['--frame-bg']).toEqual(toneFrom('#336633')['--frame-bg']);
    const own = partTokens({ parts: { canvas: 'ocean' } }, 'notes');
    expect(own['--panel']).toEqual(COOL['--panel']);
    expect(own['--accent']).toEqual(LANKA_ACCENT['--accent']);
    // Cool on purpose, over warm surfaces
    expect(partTokens({ surfaces: 'warm', parts: { notes: 'cool' } }, 'notes')['--panel']).toEqual(COOL['--panel']);
  });

  describe('its stylesheet', () => {
    const look: LookChoices = { accent: '#0d7a6e', parts: { canvas: 'ocean', notes: '#336633' } };

    it('is empty without a colour per part', () => {
      expect(partRules({}, 0)).toBe('');
      expect(partRules({ surfaces: 'warm', accent: '#0d7a6e', parts: {} }, 1)).toBe('');
    });

    it('writes every part out, since one lies inside another, in the theme’s colours', () => {
      const light = partRules(look, 0);
      const dark = partRules(look, 1);
      for (const part of LOOK_PARTS) expect(light).toContain(`${PART_SCOPES[part]}{--`);
      expect(light).toContain(`--panel:${partTokens(look, 'notes')['--panel']![0]}`);
      expect(dark).toContain(`--panel:${partTokens(look, 'notes')['--panel']![1]}`);
      expect(light).toContain(':where(.lk-node, .cv-preview-note){color:var(--fg)}');
      expect(light).not.toEqual(dark);
    });

    it('takes no text from a saved look into CSS: only colours it worked out', () => {
      const bad = cleanLook({ parts: { canvas: 'red;}body{display:none', notes: '#ffffff', frame: '#FFFFFF}' } });
      expect(bad).toEqual({ parts: { notes: '#ffffff' } });
      expect(partRules(bad, 0)).not.toContain('display');
      // Only the fixed CSS declarations from styles.css may contain expressions.
      const fixed = new Set(['color:var(--fg)', ...Object.entries(PART_DERIVED).map(([key, value]) => key + ':' + value)]);
      const declarations = partRules(bad, 0).split('\n').flatMap((line) => line.replace(/^[^{]*\{|\}$/g, '').split(';'));
      for (const declaration of declarations) {
        if (!fixed.has(declaration)) expect(declaration).toMatch(/^--[\w-]+:#[0-9a-f]{6}$/);
      }
    });
  });
});

describe('the frame’s glow', () => {
  const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const mix = (colour: string, under: string, share: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(colour.slice(i, i + 2), 16) * share + parseInt(under.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
  const TONES: [string, Tokens][] = [['Cool', COOL], ...SURFACES.slice(1).map((s): [string, Tokens] => [s.label, s.tone]), ...['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#000000', '#ffffff'].map((hex): [string, Tokens] => [`From ${hex}`, toneFrom(hex)])];
  const SOME = [undefined, ...ACCENTS.map((a) => a.hex), '#ffff00', '#00ffff', '#000000', '#ffffff', '#ff00ff'];

  it('is the share styles.css mixes, and the frame’s muted text is the mix it makes', () => {
    expect(styles).toContain(`--frame-glow: light-dark(color-mix(in srgb, var(--accent) ${Math.round(FRAME_GLOW[0] * 100)}%, transparent), color-mix(in srgb, var(--accent-fill) ${Math.round(FRAME_GLOW[1] * 100)}%, transparent));`);
    expect(styles).toContain(`--frame-muted: color-mix(in srgb, var(--fg-2) ${Math.round(FRAME_MUTED * 100)}%, var(--muted));`);
  });

  it('lets the window\u2019s blur through at the share styles.css gives, with Lanka\u2019s own text readable over the system\u2019s material', () => {
    expect(styles).toMatch(new RegExp(`:root\\[data-frost\\] \\{\\s*--frame-opacity: var\\(--look-opacity, ${Math.round(FROST_OPACITY * 100)}%\\);`));
    // The material behind the frame: vibrancy and Mica follow the system's theme, here with a bright or dark desktop bleeding through
    const MATERIAL = ['#c8c8c8', '#3a3a3a'] as const;
    const t = { ...COOL, ...LANKA_ACCENT };
    for (const side of [0, 1] as const) {
      for (const opacity of [FROST_OPACITY, OPACITY_RANGE.min / 100]) {
        const tint = mix(t['--frame-bg']![side], MATERIAL[side], opacity);
        const glowed = mix(t[side ? '--accent-fill' : '--accent']![side], tint, FRAME_GLOW[side]);
        const muted = mix(t['--fg-2']![side], t['--muted']![side], FRAME_MUTED);
        for (const text of [t['--fg']![side], t['--fg-2']![side], muted, t['--accent-strong']![side]]) {
          expect(contrast(text, tint), `${text} on ${tint}, ${opacity}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(text, glowed), `${text} on ${glowed}, ${opacity}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('keeps text on the frame readable at the heart of the glow: every tone, any accent, both themes', () => {
    for (const [label, tone] of TONES) {
      for (const accent of SOME) {
        const own = !accent && tone === COOL;
        const t = { ...tone, ...(own ? LANKA_ACCENT : accentTokens(accent ?? ACCENTS[0].hex, tone === COOL ? undefined : tone)) };
        for (const side of [0, 1] as const) {
          const glowed = mix(t[side ? '--accent-fill' : '--accent']![side], t['--frame-bg']![side], FRAME_GLOW[side]);
          const at = `${accent ?? 'Lanka blue'} on ${label} ${side ? 'dark' : 'light'}`;
          const muted = mix(t['--fg-2']![side], t['--muted']![side], FRAME_MUTED);
          for (const [name, text] of [['--fg', t['--fg']![side]], ['--fg-2', t['--fg-2']![side]], ['frame muted', muted], ['--accent-strong', t['--accent-strong']![side]], ['--warning-strong', t['--warning-strong']![side]]] as const) {
            expect(contrast(text, glowed), `${name}, ${at}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });

  it('a frame of its own colour too', () => {
    for (const value of [...SURFACES.map((s) => s.id), '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#000000', '#ffffff', '#808080']) {
      for (const accent of SOME) {
        const t = partTokens({ accent, parts: { frame: value } }, 'frame');
        for (const side of [0, 1] as const) {
          const glowed = mix(t[side ? '--accent-fill' : '--accent']![side], t['--frame-bg']![side], FRAME_GLOW[side]);
          const muted = mix(t['--fg-2']![side], t['--muted']![side], FRAME_MUTED);
          for (const text of [muted, t['--accent-strong']![side], t['--warning-strong']![side]]) expect(contrast(text, glowed), `${accent} on ${value}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});

describe('canvas patterns', () => {
  it('have one each, with dots first: what Lanka shows when none is set', () => {
    expect(CANVAS_PATTERNS[0].id).toBe('dots');
    expect(new Set(CANVAS_PATTERNS.map((p) => p.id)).size).toBe(CANVAS_PATTERNS.length);
  });
});

describe('a four-corner glow', () => {
  const mix = (colour: string, under: string, share: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(colour.slice(i, i + 2), 16) * share + parseInt(under.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
  const glow = (colours: string[], strength = 100): LookGlow => ({ corners: colours.map((colour) => ({ colour, size: 60, strength })) as LookGlow['corners'], rotate: 0 });
  const SETS = [['#ffff00', '#ffffff', '#00ffff', '#ffffff'], ['#000000', '#ff0000', '#00ff00', '#0000ff'], ['#ff00ff', '#ffff00', '#ffffff', '#000000']];

  it('keeps text readable on every corner at full strength, in both themes and over the window\u2019s material', () => {
    const MATERIAL = ['#c8c8c8', '#3a3a3a'] as const;
    for (const colours of SETS) {
      const g = glow(colours);
      for (const [label, tone] of [['Cool', COOL], ['Warm', SURFACES[2].tone]] as const) {
        const t = { ...tone, ...accentTokens('#1f57e0', tone === COOL ? undefined : tone, g) };
        for (const side of [0, 1] as const) {
          for (const opacity of [OPACITY_RANGE.min / 100, 1]) {
            const tint = mix(t['--frame-bg']![side], MATERIAL[side], opacity);
            for (const c of colours) {
              const glowed = mix(glowColour(c, side), tint, CORNER_GLOW[side]);
              const muted = mix(t['--fg-2']![side], t['--muted']![side], FRAME_MUTED);
              for (const [name, text] of [['--fg', t['--fg']![side]], ['muted', muted], ['--accent-strong', t['--accent-strong']![side]], ['--warning-strong', t['--warning-strong']![side]]] as const) {
                if (opacity < 1 && name !== '--fg' && name !== 'muted') continue;
                expect(contrast(text, glowed), `${name} on ${c}, ${label} ${side ? 'dark' : 'light'}, ${opacity}`).toBeGreaterThanOrEqual(4.5);
              }
            }
          }
        }
      }
    }
  });

  it('is drawn as one layer per corner, turned about the centre, and strength 0 draws nothing', () => {
    const g = glow(['#ff0000', '#00ff00', '#0000ff', '#ffff00']);
    expect(glowLayers(g, 0).match(/radial-gradient/g)).toHaveLength(4);
    expect(glowLayers(g, 0)).toContain('at 0.0% 0.0%');
    expect(glowLayers({ ...g, rotate: 90 }, 0)).toContain('at 100.0% 0.0%');
    expect(glowLayers(glow(['#ff0000', '#00ff00', '#0000ff', '#ffff00'], 0), 1)).toContain(' 0%, transparent)');
  });

  it('keeps the frame, canvas and preview surfaces free of noise textures', () => {
    for (const path of ['./shell.css', '../canvas/canvas.css', '../dev/scenes/panel.css']) {
      expect(readFileSync(new URL(path, import.meta.url), 'utf8')).not.toContain('feTurbulence');
    }
  });

  it('uses the default window opacity in the CSS', () => {
    expect(FROST_OPACITY * 100).toBe(OPACITY_RANGE.default);
  });
});

describe('patternInk', () => {
  it('fades the pattern below Lanka’s own strength and mixes in the text colour above it', () => {
    expect(patternInk(50, 'var(--line)')).toBe('color-mix(in srgb, var(--line) 100%, transparent)');
    expect(patternInk(0, 'var(--line)')).toBe('color-mix(in srgb, var(--line) 0%, transparent)');
    expect(patternInk(100, 'var(--line)')).toBe('color-mix(in srgb, var(--fg) 40%, var(--line))');
  });
});
