// Personalize: scheme and colour previews, live frame and canvas settings, then this computer’s controls.

import { useId, useState, type CSSProperties } from 'react';
import { Check, CircleDashed, CircleDot, FileText, Monitor, Moon, Rocket, Sun } from 'lucide-react';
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
import { DIAGRAM_LAYOUTS, setDiagramLayout, useDiagramLayout, type DiagramLayout } from './diagramLayout.ts';
import { ICON_TILES, setIconTiles, useIconTiles } from './iconTiles.ts';
import { WHEEL_MODES, setWheelMode, useWheelMode } from './wheel.ts';
import { setActionSounds, useActionSounds } from '../notifications/sound.ts';

const schemeIcons = { system: Monitor, light: Sun, dark: Moon };

/** One setting's choices, as a radio group. */
function Choice<T extends string | boolean>({ id, title, options, value, onChange }: { id: string; title: string; options: readonly { id: T; label: string }[]; value: T; onChange(next: T): void }) {
  return (
    <section className="look-choice" aria-labelledby={id}>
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
function CanvasPreview({ pattern, gap, strength, layout }: { pattern: string; gap: number; strength: number; layout: DiagramLayout }) {
  const crosses = useId();
  const style = { '--cv-gap': `${gap}px`, '--cv-gap-5': `${gap * 5}px`, '--cv-ink': patternInk(strength, 'var(--line-strong)'), '--cv-soft': patternInk(strength, 'var(--line)') } as CSSProperties;
  return (
    <div className="cv-preview" data-pattern={pattern} style={style} aria-hidden="true">
      {pattern === 'cross' && (
        <svg className="cv-crosses" width="100%" height="100%">
          <pattern id={crosses} width={gap * 2} height={gap * 2} patternUnits="userSpaceOnUse">
            <path d="M-5 0H5M0-5V5" transform={`translate(${gap}, ${gap})`} stroke="var(--cv-ink)" />
          </pattern>
          <rect width="100%" height="100%" fill={`url(#${crosses})`} />
        </svg>
      )}
      <div className="cv-sample">
        <div className="cv-preview-note">
          <div className="cv-icon"><Rocket size={18} /></div>
          <b>Release plan</b>
          <span><CircleDot size={13} /> In progress</span>
        </div>
        <svg className="cv-link" width="70" height="48" viewBox="0 0 70 48" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d={layout === 'elk' ? 'M4 3V24H66V45' : 'M4 3C4 36 66 12 66 45'} strokeLinejoin="round" />
          <path d="m62 41 4 4 4-4" />
          <circle cx="4" cy="3" r="2" fill="currentColor" />
        </svg>
        <div className="cv-preview-note is-second">
          <div className="cv-icon"><FileText size={18} /></div>
          <b>Release notes</b>
          <span><CircleDashed size={13} /> Planned</span>
        </div>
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
  const dark = useDark();
  const gap = look.patternGap ?? PATTERN_GAP.default;
  const strength = look.patternStrength ?? PATTERN_STRENGTH.default;
  const custom = !ACCENTS.some((a) => a.hex === accent);
  const [partsOpen, setPartsOpen] = useState(!!look.parts);
  return (
    <Modal title="Personalize" onClose={onClose} width={940} className="look-dialog">
      <div className="look">
        <section className="look-column look-scheme" aria-labelledby="look-theme">
          <h3 id="look-theme">Colour scheme</h3>
          <div className="look-row schemes" role="radiogroup" aria-label="Theme" onKeyDown={radioArrows}>
            {THEMES.map((t) => {
              const Icon = schemeIcons[t.id];
              return <button key={t.id} type="button" className="scheme-card" role="radio" aria-checked={theme === t.id} tabIndex={theme === t.id ? 0 : -1} {...(theme === t.id ? { 'data-autofocus': true } : {})} onClick={() => setTheme(t.id)}>
                <Icon size={15} aria-hidden />
                {t.label}
              </button>;
            })}
          </div>
        </section>
        <section className="look-column look-accent" aria-labelledby="look-accent">
          <div className="look-group-head">
            <h3 id="look-accent">Accent colour</h3>
            <div className="look-row" role="radiogroup" aria-label="Accent kind" onKeyDown={radioArrows}>
              {ACCENT_KINDS.map((k) => (
                <button key={k.id} type="button" className={`btn small${(look.glow ? 'map' : 'one') === k.id ? ' is-on' : ''}`} role="radio" aria-checked={(look.glow ? 'map' : 'one') === k.id} tabIndex={(look.glow ? 'map' : 'one') === k.id ? 0 : -1} onClick={() => setLook({ glow: k.id === 'map' ? (look.glow ?? seedGlow(accent)) : undefined })}>
                  {k.label}
                </button>
              ))}
            </div>
          </div>
          {look.glow && <GlowEditor look={look} />}
          <div className="accents" role="radiogroup" aria-labelledby="look-accent" onKeyDown={radioArrows}>
            {ACCENTS.map((a) => (
              <button key={a.id} type="button" className="look-swatch" style={{ '--tone': a.hex } as CSSProperties} role="radio" aria-checked={accent === a.hex} tabIndex={accent === a.hex || (custom && a.hex === ACCENTS[0].hex) ? 0 : -1} aria-label={a.label} title={a.label} onClick={() => setLook({ accent: a.hex })}>
                <span className="accent-sample" aria-hidden="true">{accent === a.hex && <Check size={14} />}</span>
                {a.label}
              </button>
            ))}
          </div>
          <div className="look-custom">
            <ColourButton className={custom ? 'is-on' : ''} value={accent} label="Your own accent colour" onChange={(hex) => setLookLive({ accent: hex })}>
              {custom ? accent : 'Custom accent'}
            </ColourButton>
          </div>
        </section>
        <section aria-labelledby="look-frame">
          <h3 id="look-frame">Interface</h3>
          <div className="look-sliders">
            <Slider label="Window opacity" detail="Adjust how much shows through the frame on Mac and Windows 11." value={look.opacity ?? OPACITY_RANGE.default} min={OPACITY_RANGE.min} max={OPACITY_RANGE.max} format={(v) => `${v}%`} onChange={(v) => setLookLive({ opacity: v })} />
            <Slider label="Grain" detail="Add texture to the frame. Reduced transparency turns grain off." value={look.grain ?? GRAIN.default} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => setLookLive({ grain: v })} />
          </div>
        </section>
        <section aria-labelledby="look-surfaces">
          <h3 id="look-surfaces">Surfaces</h3>
          <div className="look-row" role="radiogroup" aria-labelledby="look-surfaces" onKeyDown={radioArrows}>
            {SURFACES.map((s) => (
              <button key={s.id} type="button" className={`btn small${surfaces === s.id ? ' is-on' : ''}`} role="radio" aria-checked={surfaces === s.id} tabIndex={surfaces === s.id || (!surfaces && s.id === 'cool') ? 0 : -1} onClick={() => setLook({ surfaces: s.id, tint: undefined, parts: undefined })}>
                <span className="look-dot" style={{ background: dark ? partSwatch(s.id, 1) : s.swatch }} aria-hidden="true" /> {dark && s.id === 'cool' ? 'Default' : s.label}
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
        <section aria-labelledby="look-canvas">
          <h3 id="look-canvas">Canvas</h3>
          <div className="look-canvas">
            <div className="look-canvas-controls">
              <CanvasColour value={look.parts?.canvas} />
              <label className="look-texture">
                Background texture
                <select value={pattern} onChange={(e) => {
                  const next = CANVAS_PATTERNS.find((p) => p.id === e.target.value);
                  if (next) setLook({ pattern: next.id === 'dots' ? undefined : next.id });
                }}>
                  {CANVAS_PATTERNS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
            </div>
            <div className="look-sliders">
              <Slider label="Pattern spacing" detail="Set the distance between marks on the canvas." value={gap} min={PATTERN_GAP.min} max={PATTERN_GAP.max} format={(v) => `${v} px`} onChange={(v) => setLookLive({ patternGap: v })} />
              <Slider label="Pattern contrast" detail="Make the pattern more or less visible." value={strength} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => setLookLive({ patternStrength: v })} />
              <Slider label="Canvas grain" detail="Add texture behind notes when transparency is allowed." value={look.canvasGrain ?? 0} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => setLookLive({ canvasGrain: v || undefined })} />
            </div>
          </div>
        </section>
        <div className="look-side">
          <aside className="look-preview" aria-label="Canvas preview">
            <CanvasPreview pattern={pattern} gap={gap} strength={strength} layout={layout} />
          </aside>
          <section aria-labelledby="look-controls">
            <h3 id="look-controls">Controls</h3>
            <div className="look-controls">
              <Choice id="look-layout" title="Diagram layout" options={DIAGRAM_LAYOUTS} value={layout} onChange={setDiagramLayout} />
              <Choice id="look-tiles" title="Icon tiles" options={ICON_TILES} value={tiles} onChange={setIconTiles} />
              <Choice id="look-wheel" title="Scroll wheel" options={WHEEL_MODES} value={wheel} onChange={setWheelMode} />
              <Choice id="look-sounds" title="Sounds for state changes" options={ON_OFF} value={sounds} onChange={setActionSounds} />
            </div>
          </section>
        </div>
        <footer className="look-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              resetLook();
              setDiagramLayout('elk');
              setIconTiles('light');
              setTheme('system');
            }}
          >
            Revert to defaults
          </button>
          <span className="muted small">Saved on this computer.</span>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </Modal>
  );
}
