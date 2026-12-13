// The accent as a colour map (Personalize): a small window that shows the frame as it will glow, with a dot in each of its four
// corners to pick, and a colour, size and strength for the picked one, plus the rotation of the whole gradient. Only the frame glows.

import { useState, type CSSProperties } from 'react';
import { GLOW_SIZE, GRAIN, type GlowCorner, type LookGlow } from '@lanka/core';
import { ColourButton, hexToHsv, hsvToHex } from '../ui/ColourPicker.tsx';
import { Slider } from '../ui/Slider.tsx';
import { radioArrows } from '../ui/radio.ts';
import { GLOW_CORNER_NAMES, glowLayers, grainLayer } from './look-colours.ts';
import { setLookLive, type Look } from './look.ts';
import { useDark } from './theme.ts';

/** Four corners from one colour: its neighbours on the colour wheel in the others, so a gradient starts out pleasant. */
export function seedGlow(accent: string): LookGlow {
  const [h, s, v] = hexToHsv(accent);
  const near = (by: number) => hsvToHex([(h + by + 360) % 360, s, v]);
  return {
    corners: [
      { colour: accent, size: 60, strength: 100 },
      { colour: near(40), size: 45, strength: 70 },
      { colour: near(-40), size: 50, strength: 55 },
      { colour: near(80), size: 40, strength: 45 },
    ],
    rotate: 0,
  };
}

/** The dots sit in the window's corners, in the order of `GLOW_CORNER_NAMES`. */
const DOTS = ['is-tl', 'is-tr', 'is-br', 'is-bl'] as const;

export function GlowEditor({ look }: { look: Look }) {
  const glow = look.glow!;
  const side = useDark() ? 1 : 0;
  const [picked, setPicked] = useState(0);
  const corner = glow.corners[picked]!;
  const edit = (patch: Partial<GlowCorner>) => setLookLive({ glow: { ...glow, corners: glow.corners.map((c, i) => (i === picked ? { ...c, ...patch } : c)) as LookGlow['corners'] } });
  const grain = look.grain ?? GRAIN.default;
  const background = [grain ? grainLayer(grain) : undefined, glowLayers(glow, side), 'var(--frame-bg)'].filter(Boolean).join(', ');
  return (
    <div className="glow">
      <div className="glow-preview" style={{ background } as CSSProperties}>
        <div className="glow-side" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className="glow-island" aria-hidden="true" />
        <div className="glow-dots" role="radiogroup" aria-label="Glow corner" onKeyDown={radioArrows}>
          {glow.corners.map((c, i) => (
            <button
              key={GLOW_CORNER_NAMES[i]}
              type="button"
              className={`glow-dot ${DOTS[i]}`}
              style={{ background: c.colour, opacity: c.strength ? 1 : 0.45 }}
              role="radio"
              aria-checked={picked === i}
              tabIndex={picked === i ? 0 : -1}
              aria-label={`${GLOW_CORNER_NAMES[i]} corner`}
              title={`${GLOW_CORNER_NAMES[i]}: ${c.colour}, ${c.strength}% strong`}
              onClick={() => setPicked(i)}
            />
          ))}
        </div>
      </div>
      <div className="glow-corner">
        <ColourButton value={corner.colour} label={`${GLOW_CORNER_NAMES[picked]} colour`} onChange={(colour) => edit({ colour })}>
          {GLOW_CORNER_NAMES[picked]}
        </ColourButton>
        <Slider label="Size" value={corner.size} min={GLOW_SIZE.min} max={GLOW_SIZE.max} format={(v) => `${v}%`} onChange={(size) => edit({ size })} />
        <Slider label="Strength" value={corner.strength} min={0} max={100} format={(v) => `${v}%`} onChange={(strength) => edit({ strength })} />
      </div>
      <Slider label="Rotation" value={glow.rotate} min={0} max={359} format={(v) => `${v}°`} onChange={(rotate) => setLookLive({ glow: { ...glow, rotate } })} />
    </div>
  );
}
