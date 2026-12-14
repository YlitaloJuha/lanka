// A person's look that follows their account (Personalize): theme, accent, surfaces, the canvas's pattern and a colour per
// part. One rule for reading it, in browsers and on the server, and what happens when a browser and the account meet.

export const LOOK_THEMES = ['system', 'light', 'dark'] as const;
export const LOOK_SURFACES = ['cool', 'neutral', 'warm', 'ocean', 'forest', 'clay', 'rose', 'plum'] as const;
export const LOOK_PATTERNS = ['dots', 'lines', 'graph', 'cross', 'none'] as const;
/** What can take a colour of its own. */
export const LOOK_PARTS = ['canvas', 'notes', 'windows', 'frame'] as const;
export const LANKA_BLUE = '#1f57e0';
/** Window opacity: how much of the frame's tint shows where the window frosts; 100 is opaque. */
export const OPACITY_RANGE = { min: 30, max: 100, default: 100 } as const;
/** Grain over the frame, 0 to 100; 50 is Lanka's own, 0 none. */
export const GRAIN = { default: 50 } as const;
/** The canvas pattern's gap in px at zoom 1 (26 is the grid) and strength (50 is Lanka's own). */
export const PATTERN_GAP = { min: 8, max: 64, default: 26 } as const;
export const PATTERN_STRENGTH = { default: 50 } as const;
/** A glow corner's size (percent of the base size). */
export const GLOW_SIZE = { min: 10, max: 100 } as const;

export type LookTheme = (typeof LOOK_THEMES)[number];
export type LookSurface = (typeof LOOK_SURFACES)[number];
export type LookPattern = (typeof LOOK_PATTERNS)[number];
export type LookPart = (typeof LOOK_PARTS)[number];

/** One corner of the frame's glow: its colour, size and strength (0 to 100). */
export interface GlowCorner {
  colour: string;
  size: number;
  strength: number;
}

/** The frame's glow from four corners (top left, top right, bottom right, bottom left), turned `rotate` degrees. */
export interface LookGlow {
  corners: [GlowCorner, GlowCorner, GlowCorner, GlowCorner];
  rotate: number;
}

export interface LookChoices {
  /** Follows the system when not set. */
  theme?: LookTheme;
  /** A colour; Lanka blue when not set. */
  accent?: string;
  surfaces?: LookSurface;
  /** Surfaces from your own colour, instead of `surfaces`. */
  tint?: string;
  /** Dots when not set. */
  pattern?: LookPattern;
  /** A surface or your own colour per part; a part not listed takes the surfaces. */
  parts?: Partial<Record<LookPart, LookSurface | string>>;
  /** Four corner colours for the frame's glow, instead of the accent's one. */
  glow?: LookGlow;
  /** Window opacity 30 to 100 (100 when not set). */
  opacity?: number;
  /** Grain over the frame 0 to 100 (50 when not set). */
  grain?: number;
  /** Pattern gap 8 to 64 px (26 when not set). */
  patternGap?: number;
  /** Pattern strength 0 to 100 (50 when not set). */
  patternStrength?: number;
  /** Grain over the canvas 1 to 100 (none when not set). */
  canvasGrain?: number;
}

/** The look on an account; `at` 0 means none was ever saved. It only grows, so an older answer is known as older. */
export interface AccountLook {
  look: LookChoices;
  at: number;
}

export const isHexColour = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

const clamp = (v: unknown, min: number, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : undefined);

function cleanGlow(v: unknown): LookGlow | undefined {
  const raw = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  if (!Array.isArray(raw.corners) || raw.corners.length !== 4) return undefined;
  const corners: GlowCorner[] = [];
  for (const c of raw.corners as Record<string, unknown>[]) {
    const size = clamp(c?.size, GLOW_SIZE.min, GLOW_SIZE.max);
    const strength = clamp(c?.strength, 0, 100);
    if (!c || !isHexColour(c.colour) || size === undefined || strength === undefined) return undefined;
    corners.push({ colour: c.colour.toLowerCase(), size, strength });
  }
  const turn = typeof raw.rotate === 'number' && Number.isFinite(raw.rotate) ? Math.round(raw.rotate) : 0;
  return { corners: corners as LookGlow['corners'], rotate: ((turn % 360) + 360) % 360 };
}

const isIn = <T extends string>(list: readonly T[], v: unknown): v is T => list.includes(v as T);

/** Only what's valid, lower case, with what is the default anyway left out: two equal looks read the same. */
export function cleanLook(v: unknown): LookChoices {
  if (!v || typeof v !== 'object') return {};
  const raw = v as Record<string, unknown>;
  const parts: NonNullable<LookChoices['parts']> = {};
  const given = raw.parts && typeof raw.parts === 'object' ? (raw.parts as Record<string, unknown>) : {};
  for (const part of LOOK_PARTS) {
    const value = given[part];
    if (isHexColour(value)) parts[part] = value.toLowerCase();
    else if (isIn(LOOK_SURFACES, value)) parts[part] = value;
  }
  const theme = raw.theme === 'black' ? 'dark' : raw.theme;
  const tint = isHexColour(raw.tint) ? raw.tint.toLowerCase() : undefined;
  const accent = isHexColour(raw.accent) ? raw.accent.toLowerCase() : undefined;
  const glow = cleanGlow(raw.glow);
  const opacity = clamp(raw.opacity, OPACITY_RANGE.min, OPACITY_RANGE.max);
  const grain = clamp(raw.grain, 0, 100);
  const patternGap = clamp(raw.patternGap, PATTERN_GAP.min, PATTERN_GAP.max);
  const patternStrength = clamp(raw.patternStrength, 0, 100);
  const canvasGrain = clamp(raw.canvasGrain, 0, 100);
  return {
    ...(isIn(LOOK_THEMES, theme) && theme !== 'system' ? { theme } : {}),
    ...(accent && accent !== LANKA_BLUE ? { accent } : {}),
    ...(!tint && isIn(LOOK_SURFACES, raw.surfaces) && raw.surfaces !== 'cool' ? { surfaces: raw.surfaces } : {}),
    ...(tint ? { tint } : {}),
    ...(isIn(LOOK_PATTERNS, raw.pattern) && raw.pattern !== 'dots' ? { pattern: raw.pattern } : {}),
    ...(Object.keys(parts).length ? { parts } : {}),
    ...(glow ? { glow } : {}),
    ...(opacity !== undefined && opacity !== OPACITY_RANGE.default ? { opacity } : {}),
    ...(grain !== undefined && grain !== GRAIN.default ? { grain } : {}),
    ...(patternGap !== undefined && patternGap !== PATTERN_GAP.default ? { patternGap } : {}),
    ...(patternStrength !== undefined && patternStrength !== PATTERN_STRENGTH.default ? { patternStrength } : {}),
    ...(canvasGrain ? { canvasGrain } : {}),
  };
}

export const canonicalLook = (look: unknown) => JSON.stringify(cleanLook(look));
export const NO_LOOK = canonicalLook({});

/** What a browser last agreed with an account. */
export interface LookMark {
  user: string;
  /** The account's `at` then. */
  at: number;
  /** The look then (`canonicalLook`). */
  seen: string;
  /** When this browser last changed its look. */
  changedAt?: number;
}

/** Show the account's look here, send this browser's to the account, or ask which one. */
export type LookStep = 'take' | 'push' | 'ask';

export function lookStep(me: string, mark: LookMark | undefined, here: string, account: AccountLook): LookStep {
  // The copy here is someone else's: not this person's choice to keep
  if (mark && mark.user !== me) return 'take';
  if (!mark) {
    // A browser meeting this account for the first time: asks only when both really have a look of their own
    if (!account.at) return here === NO_LOOK ? 'take' : 'push';
    return here === NO_LOOK || here === canonicalLook(account.look) ? 'take' : 'ask';
  }
  const changedHere = here !== mark.seen;
  // Not "newer": a restored database goes back in time, and browsers should follow it
  const changedThere = account.at !== mark.at;
  // Last change wins
  if (changedHere && changedThere) return (mark.changedAt ?? 0) > account.at ? 'push' : 'take';
  return changedHere ? 'push' : 'take';
}
