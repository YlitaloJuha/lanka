// Personalize: how Lanka looks and behaves. Colours on one side (light or dark, accent, surfaces and a colour per part, the
// canvas's pattern), which follow the account; the rest on the other, for this browser (diagrams, the wheel,
// sounds, windows). Each choice shows at once.

import { useState, type CSSProperties } from 'react';
import { Check } from 'lucide-react';
import type { LookPart } from '@lanka/core';
import { Modal } from '../ui/Modal.tsx';
import { radioArrows } from '../ui/radio.ts';
import { ACCENTS, CANVAS_COLOURS, CANVAS_PATTERNS, SURFACES, isHexColour, partSwatch, patternInk } from './look-colours.ts';
import { resetLook, setLook, setLookLive, setPart, useLook } from './look.ts';
import { ColourButton } from '../ui/ColourPicker.tsx';
import { Slider } from '../ui/Slider.tsx';
import { GlowEditor, seedGlow } from './GlowEditor.tsx';
import { GRAIN, OPACITY_RANGE, PATTERN_GAP, PATTERN_STRENGTH } from '@lanka/core';
import { setTheme, THEMES, useDark, useTheme } from './theme.ts';
import { DIAGRAM_LAYOUTS, setDiagramLayout, useDiagramLayout } from './diagramLayout.ts';
import { ICON_TILES, setIconTiles, useIconTiles } from './iconTiles.ts';
import { WHEEL_MODES, setWheelMode, useWheelMode } from './wheel.ts';
import { setActionSounds, useActionSounds } from '../notifications/sound.ts';

/** One setting's choices, as a radio group. */
function Choice<T extends string | boolean>({ id, title, options, value, onChange }: { id: string; title: string; options: readonly { id: T; label: string }[]; value: T; onChange(next: T): void }) {
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <div className="look-row" role="radiogroup" aria-labelledby={id} onKeyDown={radioArrows}>
        {options.map((o) => (
          <button key={String(o.id)} type="button" className={`btn small${value === o.id ? ' is-on' : ''}`} role="radio" aria-checked={value === o.id} tabIndex={value === o.id ? 0 : -1} onClick={() => onChange(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    </section>
  );
}

const ACCENT_KINDS = [
  { id: 'one', label: 'One colour' },
  { id: 'map', label: 'Four corners' },
] as const;

const ON_OFF = [
  { id: false, label: 'Off' },
  { id: true, label: 'On' },
] as const;

const PARTS: { id: LookPart; label: string; about: string }[] = [
  { id: 'notes', label: 'Notes', about: 'Notes and files on a canvas' },
  { id: 'windows', label: 'Windows', about: 'The page, the panel, dialogs and menus' },
  { id: 'frame', label: 'Frame', about: 'The sidebar and what is around the page and the panel' },
];

/** One part's colour: the surfaces chosen above, one of ours, or your own. */
function PartRow({ part, label, about, value }: { part: LookPart; label: string; about: string; value: string | undefined }) {
  const own = isHexColour(value) ? value : undefined;
  const side = useDark() ? 1 : 0;
  return (
    <div className="look-part">
      <span title={about}>{label}</span>
      <div className="look-row look-tones" role="radiogroup" aria-label={`${label} colour`} onKeyDown={radioArrows}>
        <button type="button" className={`btn small${value ? '' : ' is-on'}`} role="radio" aria-checked={!value} tabIndex={!value || own ? 0 : -1} title="Like the surfaces above" onClick={() => setPart(part, undefined)}>
          Same
        </button>
        {SURFACES.map((s) => (
          <button key={s.id} type="button" className="look-tone" style={{ background: partSwatch(s.id, side) }} role="radio" aria-checked={value === s.id} tabIndex={value === s.id ? 0 : -1} aria-label={s.label} title={s.label} onClick={() => setPart(part, s.id)} />
        ))}
      </div>
      <ColourButton className={own ? 'is-on' : ''} value={own ?? partSwatch(value ?? 'cool', side)} label={`Your own colour for ${label.toLowerCase()}`} onChange={(hex) => setPart(part, hex)} />
    </div>
  );
}

/** The canvas's colour: Default follows the surfaces; a few calm colours, or your own. It is the canvas part's colour. */
function CanvasColour({ value }: { value: string | undefined }) {
  const own = isHexColour(value) && !CANVAS_COLOURS.some((c) => c.hex === value) ? value : undefined;
  return (
    <div className="look-part">
      <span title="The canvas behind the notes, and its toolbars">Colour</span>
      <div className="look-row look-tones" role="radiogroup" aria-label="Canvas colour" onKeyDown={radioArrows}>
        <button type="button" className={`btn small${value ? '' : ' is-on'}`} role="radio" aria-checked={!value} tabIndex={!value || own ? 0 : -1} title="Follows the surfaces" onClick={() => setPart('canvas', undefined)}>
          Default
        </button>
        {CANVAS_COLOURS.map((c) => (
          <button key={c.hex} type="button" className="look-tone" style={{ background: c.hex }} role="radio" aria-checked={value === c.hex} tabIndex={value === c.hex ? 0 : -1} aria-label={c.label} title={c.label} onClick={() => setPart('canvas', c.hex)} />
        ))}
      </div>
      <ColourButton className={own ? 'is-on' : ''} value={own ?? value ?? '#e4e8ee'} label="Your own colour for canvas" onChange={(hex) => setPart('canvas', hex)} />
    </div>
  );
}

/** The canvas background as it will look: its colour, pattern, gap, strength and grain behind a couple of notes. */
function CanvasPreview({ pattern, gap, strength }: { pattern: string; gap: number; strength: number }) {
  const style = { '--cv-gap': `${gap}px`, '--cv-gap-2': `${gap * 2}px`, '--cv-gap-5': `${gap * 5}px`, '--cv-ink': patternInk(strength, 'var(--line-strong)'), '--cv-soft': patternInk(strength, 'var(--line)') } as CSSProperties;
  return (
    <div className="cv-preview" data-pattern={pattern} style={style} aria-hidden="true">
      <div className="cv-preview-note">
        <b>A note</b>
        <i />
        <i />
      </div>
      <div className="cv-preview-note is-second">
        <i />
        <i />
      </div>
    </div>
  );
}

export function LookDialog({ onClose }: { onClose(): void }) {
  const theme = useTheme();
  const layout = useDiagramLayout();
  const tiles = useIconTiles();
  const wheel = useWheelMode();
  const sounds = useActionSounds();
  const look = useLook();
  const accent = look.accent ?? ACCENTS[0].hex;
  const surfaces = look.tint ? undefined : (look.surfaces ?? 'cool');
  const pattern = look.pattern ?? 'dots';
  const gap = look.patternGap ?? PATTERN_GAP.default;
  const strength = look.patternStrength ?? PATTERN_STRENGTH.default;
  const custom = !ACCENTS.some((a) => a.hex === accent);
  const [partsOpen, setPartsOpen] = useState(!!look.parts);
  return (
    <Modal title="Personalize" onClose={onClose} width={800}>
      <div className="look">
        <div className="look-columns">
        <div className="look-column">
        <section aria-labelledby="look-theme">
          <h3 id="look-theme">Theme</h3>
          <div className="look-row" role="radiogroup" aria-labelledby="look-theme" onKeyDown={radioArrows}>
            {THEMES.map((t) => (
              <button key={t.id} type="button" className={`btn small${theme === t.id ? ' is-on' : ''}`} role="radio" aria-checked={theme === t.id} tabIndex={theme === t.id ? 0 : -1} {...(theme === t.id ? { 'data-autofocus': true } : {})} onClick={() => setTheme(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
        </section>
        <section aria-labelledby="look-accent">
          <h3 id="look-accent">Accent colour</h3>
          <div className="look-row" role="radiogroup" aria-label="Accent kind" onKeyDown={radioArrows}>
            {ACCENT_KINDS.map((k) => (
              <button key={k.id} type="button" className={`btn small${(look.glow ? 'map' : 'one') === k.id ? ' is-on' : ''}`} role="radio" aria-checked={(look.glow ? 'map' : 'one') === k.id} tabIndex={(look.glow ? 'map' : 'one') === k.id ? 0 : -1} onClick={() => setLook({ glow: k.id === 'map' ? (look.glow ?? seedGlow(accent)) : undefined })}>
                {k.label}
              </button>
            ))}
          </div>
          {look.glow && <GlowEditor look={look} />}
          <div className="look-row" role="radiogroup" aria-labelledby="look-accent" onKeyDown={radioArrows}>
            {ACCENTS.map((a) => (
              <button key={a.id} type="button" className="look-swatch" style={{ background: a.hex }} role="radio" aria-checked={accent === a.hex} tabIndex={accent === a.hex || (custom && a.hex === ACCENTS[0].hex) ? 0 : -1} aria-label={a.label} title={a.label} onClick={() => setLook({ accent: a.hex })}>
                {accent === a.hex && <Check size={14} aria-hidden="true" />}
              </button>
            ))}
            <ColourButton className={custom ? 'is-on' : ''} value={accent} label="Your own accent colour" onChange={(hex) => setLookLive({ accent: hex })}>
              Your own
            </ColourButton>
          </div>
        </section>
        <section aria-labelledby="look-frame">
          <h3 id="look-frame">Frame</h3>
          <div className="look-sliders">
            <Slider label="Window opacity" value={look.opacity ?? OPACITY_RANGE.default} min={OPACITY_RANGE.min} max={OPACITY_RANGE.max} format={(v) => `${v}%`} onChange={(v) => setLookLive({ opacity: v })} />
            <Slider label="Grain" value={look.grain ?? GRAIN.default} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => setLookLive({ grain: v })} />
          </div>
          <p className="muted small">Opacity shows in the desktop app where the window frosts (Mac, Windows 11); grain stays off when the system asks for less transparency.</p>
        </section>
        {theme !== 'black' && (
        <section aria-labelledby="look-surfaces">
          <h3 id="look-surfaces">Surfaces</h3>
          <div className="look-row" role="radiogroup" aria-labelledby="look-surfaces" onKeyDown={radioArrows}>
            {SURFACES.map((s) => (
              <button key={s.id} type="button" className={`btn small${surfaces === s.id ? ' is-on' : ''}`} role="radio" aria-checked={surfaces === s.id} tabIndex={surfaces === s.id || (!surfaces && s.id === 'cool') ? 0 : -1} onClick={() => setLook({ surfaces: s.id, tint: undefined, parts: undefined })}>
                <span className="look-dot" style={{ background: s.swatch }} aria-hidden="true" /> {s.label}
              </button>
            ))}
            <ColourButton className={look.tint ? 'is-on' : ''} value={look.tint ?? '#e4e8ee'} label="Your own surface colour" onChange={(hex) => setLookLive({ tint: hex, surfaces: undefined, parts: undefined })}>
              Your own
            </ColourButton>
          </div>
          <details className="look-parts" open={partsOpen} onToggle={(e) => setPartsOpen(e.currentTarget.open)}>
            <summary>Colour each part</summary>
            <p className="muted small">A surface above colours every part again.</p>
            {PARTS.map((p) => (
              <PartRow key={p.id} part={p.id} label={p.label} about={p.about} value={look.parts?.[p.id]} />
            ))}
          </details>
        </section>
        )}
        <section aria-labelledby="look-canvas">
          <h3 id="look-canvas">Canvas</h3>
          <div className="look-canvas">
            <div className="look-canvas-controls">
              {theme !== 'black' && <CanvasColour value={look.parts?.canvas} />}
              <div className="look-row" role="radiogroup" aria-label="Canvas pattern" onKeyDown={radioArrows}>
                {CANVAS_PATTERNS.map((p) => (
                  <button key={p.id} type="button" className={`btn small${pattern === p.id ? ' is-on' : ''}`} role="radio" aria-checked={pattern === p.id} tabIndex={pattern === p.id ? 0 : -1} onClick={() => setLook({ pattern: p.id === 'dots' ? undefined : p.id })}>
                    <span className={`look-pattern is-${p.id}`} aria-hidden="true" /> {p.label}
                  </button>
                ))}
              </div>
            </div>
            <CanvasPreview pattern={pattern} gap={gap} strength={strength} />
            <div className="look-sliders">
              <Slider label="Pattern spacing" value={gap} min={PATTERN_GAP.min} max={PATTERN_GAP.max} format={(v) => `${v} px`} onChange={(v) => setLookLive({ patternGap: v })} />
              <Slider label="Pattern contrast" value={strength} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => setLookLive({ patternStrength: v })} />
              <Slider label="Canvas grain" value={look.canvasGrain ?? 0} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => setLookLive({ canvasGrain: v || undefined })} />
            </div>
          </div>
          <p className="muted small">Spacing and strength need a pattern; grain stays off when the system asks for less transparency.</p>
        </section>
        </div>
        <div className="look-column">
          <Choice id="look-layout" title="Diagram layout" options={DIAGRAM_LAYOUTS} value={layout} onChange={setDiagramLayout} />
          <Choice id="look-tiles" title="Icon tiles" options={ICON_TILES} value={tiles} onChange={setIconTiles} />
          <Choice id="look-wheel" title="Scroll wheel" options={WHEEL_MODES} value={wheel} onChange={setWheelMode} />
          <Choice id="look-sounds" title="Sounds for state changes" options={ON_OFF} value={sounds} onChange={setActionSounds} />
        </div>
        </div>
        <p className="muted small">Saved on this computer.</p>
        <footer className="look-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              resetLook();
              setTheme('system');
            }}
          >
            Back to Lanka's look
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </Modal>
  );
}
