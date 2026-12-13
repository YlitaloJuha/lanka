// What a personal look is made of, as CSS tokens: an accent from any colour, kept readable, surface tones (ours or from
// any colour), a tone per part and the canvas's pattern. No DOM here.

import { LANKA_BLUE, LOOK_PARTS, OPACITY_RANGE, PATTERN_STRENGTH, isHexColour, type LookChoices, type LookGlow, type LookPart } from '@lanka/core';

export { isHexColour };

const LIGHT_SURFACE = '#eef1f5';
const DARK_SURFACE = '#1a212c';
/** Lanka's own tone is no tokens: the frames furthest from text in each theme, for `--accent-strong`, the accent for text on the frame. */
const LIGHT_FRAME = '#e9e3d6';
const DARK_FRAME = '#322e27';
const WHITE = '#ffffff';
/** styles.css's `--warning`, light and dark. */
const WARNING = ['#975f0e', '#e9a23b'] as const;
/** WCAG AA for text. */
const READABLE = 4.5;

type Hsl = [h: number, s: number, l: number];

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

function toHsl(hex: string): Hsl {
  const [r, g, b] = channels(hex).map((c) => c / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
  return [h, s * 100, l * 100];
}

function toHex([h, s, l]: Hsl): string {
  const sat = s / 100;
  const lig = l / 100;
  const part = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = lig - sat * Math.min(lig, 1 - lig) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}

/** The colour moved `by` points of lightness per try (darker when negative) until it's readable against `on`. */
function readableOn(hex: string, on: string, by: number): string {
  const [h, s, l] = toHsl(hex);
  let lightness = l;
  let out = hex;
  while (contrast(out, on) < READABLE && lightness >= 0 && lightness <= 100) {
    lightness += by;
    out = toHex([h, s, Math.max(0, Math.min(100, lightness))]);
  }
  return out;
}

/** The colour moved by each of `against` in turn, so it reads on all of them. */
const readableOnAll = (hex: string, against: readonly string[], by: number) => against.reduce((c, bg) => readableOn(c, bg, by), hex);

/** A corner's share at its heart at full strength, light and dark: far stronger than the one-colour glow, so the colours show. */
export const CORNER_GLOW = [0.6, 0.7] as const;
/** The hardest text on the frame (its muted text) and the palest frame under the glow, light and dark, for `glowColour`. */
const FRAME_TEXT = ['#4f4a40', '#aab0b8'] as const;
const FRAME_UNDER = ['#d2d0ca', '#3c3b38'] as const;

/** A glow corner's colour as it glows: lightened (light) or darkened (dark) until the frame's text reads on it at full strength. */
export function glowColour(hex: string, side: 0 | 1): string {
  const [h, sat, l] = toHsl(hex);
  const by = side ? -1 : 1;
  let lightness = l;
  let out = hex;
  while (contrast(FRAME_TEXT[side], over(out, FRAME_UNDER[side], CORNER_GLOW[side])) < READABLE + 0.2 && lightness >= 0 && lightness <= 100) {
    lightness += by;
    out = toHex([h, sat, Math.max(0, Math.min(100, lightness))]);
  }
  return out;
}

const shifted = (hex: string, by: number) => {
  const [h, s, l] = toHsl(hex);
  return toHex([h, s, Math.max(0, Math.min(100, l + by))]);
};

/** Light and dark values of the tokens a look replaces. */
export type Tokens = Record<string, readonly [light: string, dark: string]>;

/** `part` of a colour over another, as an accent's tint is. */
const over = (colour: string, under: string, part: number) => {
  const below = channels(under);
  return `#${channels(colour)
    .map((c, i) => Math.round(c * part + below[i]! * (1 - part)).toString(16).padStart(2, '0'))
    .join('')}`;
};
/** What a tint is mixed from: 12 % of the accent. */
const TINT = 0.12;
/** The accent's share at the heart of the frame's glow, light (`--accent`) and dark (`--accent-fill`), styles.css `--frame-glow`: text on the frame stays readable there. */
export const FRAME_GLOW = [0.12, 0.25] as const;
/** The frame's tint where the window blurs what's behind it (styles.css `:root[data-frost]` `--frame-opacity`). */
export const FROST_OPACITY = OPACITY_RANGE.default / 100;
/** Muted text on the frame is this much `--fg-2` over `--muted` (styles.css `--frame-muted`), to hold up on the glow. */
export const FRAME_MUTED = 0.65;

/** The accent tokens for any colour: as text on every surface of `tone` and behind white text, it stays readable in both themes. Warning text on the frame too. */
export function accentTokens(hex: string, tone?: Tokens, glow?: LookGlow): Tokens {
  const colour = hex.toLowerCase();
  const toned = tone?.['--frame-bg'] ? tone : undefined;
  const lightText = readableOn(colour, toned?.['--sidebar']![0] ?? LIGHT_SURFACE, -1);
  const darkText = readableOn(colour, toned?.['--elevated']![1] ?? DARK_SURFACE, 1);
  const fill = readableOn(colour, WHITE, -1);
  const [lightFrame, darkFrame] = toned?.['--frame-bg'] ?? [LIGHT_FRAME, DARK_FRAME];
  const [lightCard, darkCard] = toned?.['--elevated'] ?? [WHITE, DARK_SURFACE];
  // The glow's corners at their strength: text has to read on each, not only on the accent's one
  const glows = (side: 0 | 1, frame: string, own: string) => (glow ? glow.corners.filter((c) => c.strength > 0).map((c) => over(glowColour(c.colour, side), frame, (CORNER_GLOW[side] * c.strength) / 100)) : [over(own, frame, FRAME_GLOW[side])]);
  const lightGlows = glows(0, lightFrame, lightText);
  const darkGlows = glows(1, darkFrame, fill);
  return {
    '--accent': [lightText, darkText],
    '--accent-strong': [
      readableOnAll(shifted(lightText, -8), [lightFrame, ...lightGlows, over(lightText, lightCard, TINT)], -1),
      readableOnAll(shifted(darkText, 10), [darkFrame, ...darkGlows, over(darkText, darkCard, TINT)], 1),
    ],
    '--accent-fill': [fill, fill],
    '--accent-fill-strong': [shifted(fill, -7), shifted(fill, -7)],
    '--warning-strong': [readableOnAll(shifted(WARNING[0], -5), [lightFrame, ...lightGlows], -1), readableOnAll(WARNING[1], [darkFrame, ...darkGlows], 1)],
  };
}

/** Corner anchors on the frame, in percent: top left, top right, bottom right, bottom left. */
export const GLOW_ANCHORS = [
  [0, 0],
  [100, 0],
  [100, 100],
  [0, 100],
] as const;
export const GLOW_CORNER_NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'] as const;

/** A corner's anchor after the glow is turned about the frame's centre. */
export function glowAnchor(index: number, rotate: number): [x: number, y: number] {
  const [x, y] = GLOW_ANCHORS[index]!;
  const a = (rotate * Math.PI) / 180;
  const [dx, dy] = [x - 50, y - 50];
  return [50 + dx * Math.cos(a) - dy * Math.sin(a), 50 + dx * Math.sin(a) + dy * Math.cos(a)];
}

/** The frame's glow as background layers: a radial per corner, its strength a share of `CORNER_GLOW`; `glowColour` keeps text readable. */
export function glowLayers(glow: LookGlow, side: 0 | 1): string {
  return glow.corners
    .map((c, i) => {
      const [x, y] = glowAnchor(i, glow.rotate).map((v) => Math.round(v * 10) / 10 + 0) as [number, number];
      const share = Math.round(CORNER_GLOW[side] * c.strength * 100) / 100;
      return `radial-gradient(ellipse ${((120 * c.size) / 100).toFixed(1)}% ${((110 * c.size) / 100).toFixed(1)}% at ${x.toFixed(1)}% ${y.toFixed(1)}%, color-mix(in srgb, ${glowColour(c.colour, side)} ${share}%, transparent), transparent 100%)`;
    })
    .join(', ');
}

/** Grain as a background layer: noise from feTurbulence, as strong as `grain` (1 to 100) says. Lanka's own is in shell.css. */
export function grainLayer(grain: number): string {
  const alpha = (grain / 100) * 0.35;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 ${alpha.toFixed(3)} 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>`;
  return `url("data:image/svg+xml,${svg.replace(/</g, '%3C').replace(/>/g, '%3E')}")`;
}

/** A canvas pattern's ink from its strength (0 to 100, 50 is Lanka's own): fainter below, mixed toward the text colour above. */
export function patternInk(strength: number, base: string): string {
  if (strength <= PATTERN_STRENGTH.default) return `color-mix(in srgb, ${base} ${strength * 2}%, transparent)`;
  return `color-mix(in srgb, var(--fg) ${(strength - PATTERN_STRENGTH.default) * 0.8}%, ${base})`;
}

export const ACCENTS = [
  { id: 'lanka', label: 'Lanka blue', hex: LANKA_BLUE },
  { id: 'violet', label: 'Violet', hex: '#6e3fc4' },
  { id: 'teal', label: 'Teal', hex: '#0d7a6e' },
  { id: 'green', label: 'Green', hex: '#1e7a45' },
  { id: 'amber', label: 'Amber', hex: '#a35a00' },
  { id: 'red', label: 'Red', hex: '#c2363d' },
  { id: 'pink', label: 'Pink', hex: '#b8327a' },
  { id: 'slate', label: 'Slate', hex: '#4b5668' },
] as const;

/** Lanka's own cool slate replaces no token: styles.css is the look itself. These are its values, from there, for a part that differs from the rest. */
export const COOL: Tokens = {
  '--bg': ['#f4f6f9', '#0b0f16'],
  '--sidebar': ['#eef1f5', '#0e131b'],
  '--panel': ['#ffffff', '#141a23'],
  '--elevated': ['#ffffff', '#1a212c'],
  '--island': ['#ffffff', '#141a23'],
  '--line': ['#e1e5ec', '#222a36'],
  '--line-strong': ['#ccd2dc', '#313b4a'],
  '--hover': ['#e9edf2', '#1c2330'],
  '--active': ['#dfe4eb', '#252e3c'],
  '--frame-bg': ['#e4e8ee', '#262d38'],
  '--chart-track': ['#e9edf2', '#222a36'],
  '--fg': ['#111723', '#e7ecf3'],
  '--fg-2': ['#343d4d', '#bec6d3'],
  '--muted': ['#5c6677', '#8f99a9'],
  '--faint': ['#646b78', '#808a9a'],
};

/** Lanka's blue on its own tone, from styles.css too. */
export const LANKA_ACCENT: Tokens = {
  '--accent': ['#1f57e0', '#4c8dff'],
  '--accent-strong': ['#1743bb', '#86b2ff'],
  '--accent-fill': ['#1f57e0', '#2d68e6'],
  '--accent-fill-strong': ['#1846c2', '#2559d4'],
  '--warning-strong': ['#7f4f0b', '#e9a23b'],
};

const NEUTRAL: Tokens = {
  '--bg': ['#f5f5f5', '#0f0f10'],
  '--sidebar': ['#f0f0f0', '#121213'],
  '--panel': ['#ffffff', '#18181a'],
  '--elevated': ['#ffffff', '#1f1f21'],
  '--island': ['#ffffff', '#18181a'],
  '--line': ['#e4e4e6', '#2a2a2d'],
  '--line-strong': ['#d0d0d4', '#3b3b3f'],
  '--hover': ['#ececee', '#242427'],
  '--active': ['#e2e2e5', '#2d2d31'],
  '--frame-bg': ['#e5e5e7', '#2d2d30'],
  '--chart-track': ['#ececee', '#2a2a2d'],
  '--fg': ['#18181b', '#ededef'],
  '--fg-2': ['#3a3a40', '#c4c4c9'],
  '--muted': ['#5f5f67', '#98989f'],
  '--faint': ['#65656c', '#8c8c94'],
};

const WARM: Tokens = {
  '--bg': ['#f7f4ee', '#12100c'],
  '--sidebar': ['#f2eee6', '#15130f'],
  '--panel': ['#fffdf9', '#1b1814'],
  '--elevated': ['#fffdf9', '#221f1a'],
  '--island': ['#fffdf9', '#1b1814'],
  '--line': ['#e8e2d6', '#2f2b24'],
  '--line-strong': ['#d6cebf', '#423c33'],
  '--hover': ['#efe9dd', '#27231d'],
  '--active': ['#e6dfd1', '#312c25'],
  '--frame-bg': ['#e9e3d6', '#322e27'],
  '--chart-track': ['#efe9dd', '#2f2b24'],
  '--fg': ['#1d1a14', '#efeae1'],
  '--fg-2': ['#413b30', '#cbc4b7'],
  '--muted': ['#655e50', '#9f9788'],
  '--faint': ['#6a6354', '#938b7c'],
};

/** The Black theme's surfaces: black pages, frame and windows, with lines and cards just lifted off them. Dark side only. */
export const BLACK: Tokens = {
  '--bg': ['#000000', '#000000'],
  '--sidebar': ['#000000', '#000000'],
  '--panel': ['#0a0a0b', '#0a0a0b'],
  '--elevated': ['#0d0d0e', '#0d0d0e'],
  '--island': ['#000000', '#000000'],
  '--line': ['#262629', '#262629'],
  '--line-strong': ['#3a3a3e', '#3a3a3e'],
  '--hover': ['#18181a', '#18181a'],
  '--active': ['#232325', '#232325'],
  '--frame-bg': ['#000000', '#000000'],
  '--chart-track': ['#1e1e20', '#1e1e20'],
  '--fg': ['#f4f4f5', '#f4f4f5'],
  '--fg-2': ['#c9c9ce', '#c9c9ce'],
  '--muted': ['#9c9ca3', '#9c9ca3'],
  '--faint': ['#909097', '#909097'],
};

/** A tone from a hue, gently: surfaces take its colour, text only a hint of it. */
function tinted(h: number, sat: number): Tokens {
  const s = Math.min(sat, 38);
  const light = (l: number) => toHex([h, s, l]);
  const dark = (l: number) => toHex([h, s * 0.7, l]);
  const ink = (l: number) => toHex([h, Math.min(s, 15), l]);
  return {
    '--bg': [light(96), dark(6)],
    '--sidebar': [light(94), dark(7.5)],
    '--panel': [light(99.5), dark(10)],
    '--elevated': [light(99.5), dark(12.5)],
    '--island': [light(99.5), dark(10)],
    '--line': [light(88), dark(17)],
    '--line-strong': [light(80), dark(25)],
    '--hover': [light(92), dark(14.5)],
    '--active': [light(88), dark(18)],
    '--frame-bg': [light(86), dark(20)],
    '--chart-track': [light(92), dark(17)],
    '--fg': [ink(10), ink(93)],
    '--fg-2': [ink(24), ink(78)],
    '--muted': [ink(35), ink(66)],
    '--faint': [ink(37), ink(62)],
  };
}

/** A tone from any colour: your own, in Personalize. */
export function toneFrom(hex: string): Tokens {
  const [h, s] = toHsl(hex);
  return tinted(h, s);
}

const hued = <I extends string>(id: I, label: string, h: number, s: number) => {
  const tone = tinted(h, s);
  return { id, label, tone, swatch: tone['--frame-bg']![0] };
};

export const SURFACES = [
  { id: 'cool', label: 'Cool', tone: {} as Tokens, swatch: '#e4e8ee' },
  { id: 'neutral', label: 'Neutral', tone: NEUTRAL, swatch: '#e5e5e7' },
  { id: 'warm', label: 'Warm', tone: WARM, swatch: '#e9e3d6' },
  hued('ocean', 'Ocean', 205, 34),
  hued('forest', 'Forest', 145, 24),
  hued('clay', 'Clay', 18, 30),
  hued('rose', 'Rose', 340, 30),
  hued('plum', 'Plum', 275, 28),
] as const;

/** A few calm canvas colours: a hue the canvas takes its tone from (look.parts.canvas). */
export const CANVAS_COLOURS = [
  { label: 'Mist', hex: '#9aa7ba' },
  { label: 'Sand', hex: '#c4b595' },
  { label: 'Sage', hex: '#9db5a0' },
  { label: 'Sky', hex: '#9dbbd9' },
  { label: 'Blush', hex: '#d7aab5' },
  { label: 'Lilac', hex: '#b6a8d8' },
] as const;

export const CANVAS_PATTERNS = [
  { id: 'dots', label: 'Dots' },
  { id: 'lines', label: 'Lines' },
  { id: 'graph', label: 'Graph paper' },
  { id: 'cross', label: 'Crosses' },
  { id: 'none', label: 'Plain' },
] as const;
export type CanvasPattern = (typeof CANVAS_PATTERNS)[number]['id'];

/** Every token a look can set: what taking one off has to clear. */
export const LOOK_TOKENS = ['--canvas-grain', '--frame-glows', '--frame-grain', '--look-opacity', ...Object.keys(accentTokens('#000000')), ...new Set(SURFACES.flatMap((s) => Object.keys(s.tone)))];

/** The tone of the surfaces chosen for everything; nothing for Lanka's own. */
export const surfaceTone = (look: Pick<LookChoices, 'surfaces' | 'tint'>): Tokens | undefined => (look.tint ? toneFrom(look.tint) : SURFACES.find((s) => s.id === look.surfaces)?.tone);

/** Where each part starts on the page. Everything inside takes its colours, text too, so text is always on a surface of its own tone. Dialogs and menus count as windows, wherever they open. */
export const PART_SCOPES: Record<LookPart, string> = {
  canvas: '.lk-canvas, .cv-preview',
  notes: '.lk-node, .cv-preview-note',
  windows: '.shell-main, .panel, dialog, .popover, .menu, .tip-card, .toast',
  frame: '.app.shell',
};

/** The tokens of styles.css made from others: :root works them out from its own, so a part has to again. */
export const PART_DERIVED: Record<string, string> = {
  '--accent-soft': 'color-mix(in srgb, var(--accent) 12%, transparent)',
  '--state-none': 'var(--muted)',
  '--state-planned': 'var(--fg-2)',
  '--glass-back': 'color-mix(in srgb, var(--accent) 16%, var(--panel))',
  '--glass-frost': 'color-mix(in srgb, var(--panel) 42%, transparent)',
  '--glass-edge': 'color-mix(in srgb, var(--fg) 14%, transparent)',
  '--glass-shadow': 'color-mix(in srgb, var(--fg) 22%, transparent)',
  '--glass-ring': 'color-mix(in srgb, var(--accent) 12%, color-mix(in srgb, var(--panel) 72%, transparent))',
  '--glass-depth': 'color-mix(in srgb, var(--fg) 7%, transparent)',
  '--ring': '0 0 0 2px color-mix(in srgb, var(--accent) 55%, transparent)',
  '--focus': 'var(--accent)',
  '--row-selected': 'color-mix(in srgb, var(--accent) 14%, transparent)',
  '--row-selected-quiet': 'var(--active)',
  '--tab-underline': '2px solid var(--accent)',
  '--frame-glow': 'light-dark(color-mix(in srgb, var(--accent) 12%, transparent), color-mix(in srgb, var(--accent-fill) 25%, transparent))',
  '--frame-glow-far': 'color-mix(in srgb, var(--frame-glow) 55%, transparent)',
  '--frame-tint': 'color-mix(in srgb, var(--frame-bg) var(--frame-opacity), transparent)',
  '--frame-muted': 'color-mix(in srgb, var(--fg-2) 65%, var(--muted))',
};

/** A part in a colour of its own: surfaces only hint at theirs, this shows it. Text and lines move to suit. On notes `--panel` is the paper; elsewhere fields and buttons stand out from the window. */
function partShade(hex: string, part?: LookPart): Tokens {
  const [h, sat] = toHsl(hex);
  const s = Math.min(sat, 38);
  const light = (l: number) => toHex([h, s, l]);
  const dark = (l: number) => toHex([h, s * 0.7, l]);
  const ink = (l: number) => toHex([h, Math.min(s, 15), l]);
  return {
    '--bg': [light(90), dark(14)],
    '--sidebar': [light(88), dark(12.5)],
    '--panel': [light(part === 'notes' ? 92 : 97.5), dark(17)],
    '--elevated': [light(96), dark(20)],
    '--island': [light(94), dark(14)],
    '--line': [light(82), dark(25)],
    '--line-strong': [light(74), dark(33)],
    '--hover': [light(86), dark(22)],
    '--active': [light(82), dark(26)],
    '--frame-bg': [light(82), dark(25)],
    '--chart-track': [light(86), dark(25)],
    '--fg': [ink(10), ink(94)],
    '--fg-2': [ink(22), ink(82)],
    '--muted': [ink(32), ink(72)],
    '--faint': [ink(34), ink(69)],
  };
}

/** A part's tone from its choice: your own colour, or one of our surfaces. Cool and Neutral are the plain ones, and stay as they are. */
function partTone(value: string, part?: LookPart): Tokens {
  if (isHexColour(value)) return partShade(value, part);
  if (value === 'neutral') return NEUTRAL;
  const surface = value === 'cool' ? undefined : SURFACES.find((s) => s.id === value);
  return surface ? partShade(surface.swatch, part) : COOL;
}

/** How a part's choice shows in Personalize, in the theme showing. */
export const partSwatch = (value: string, side: 0 | 1) => partTone(value)['--frame-bg']![side];

/** A part's own tokens: its tone, and the accent kept readable on it. */
export function partTokens(look: Pick<LookChoices, 'accent' | 'surfaces' | 'tint' | 'parts' | 'glow'>, part: LookPart): Tokens {
  const value = look.parts?.[part];
  const base = surfaceTone(look);
  const tone = value ? partTone(value, part) : base?.['--frame-bg'] ? base : COOL;
  const accent = look.accent ?? LANKA_BLUE;
  const glow = part === 'frame' ? look.glow : undefined;
  return { ...tone, ...(tone === COOL && accent === LANKA_BLUE && !glow ? LANKA_ACCENT : accentTokens(accent, tone, glow)) };
}

/** The stylesheet for a look with a colour per part: every part is written out, since one lies inside another. Empty without any. */
export function partRules(look: Pick<LookChoices, 'accent' | 'surfaces' | 'tint' | 'parts' | 'glow'>, side: 0 | 1): string {
  if (!look.parts || !Object.keys(look.parts).length) return '';
  const derived = Object.entries(PART_DERIVED).map(([k, v]) => `${k}:${v}`);
  // `color` is inherited as a value, not a token: :where() sets it again, losing to any colour an element states
  return LOOK_PARTS.map((part) => `${PART_SCOPES[part]}{${[...Object.entries(partTokens(look, part)).map(([k, v]) => `${k}:${v[side]}`), ...derived].join(';')}}\n:where(${PART_SCOPES[part]}){color:var(--fg)}`).join('\n');
}
