// Our own colour picker, in place of the system's: a wide saturation and brightness square, a hue strip, then the colour, its hex
// and quick swatches. The square is one slider (left and right: saturation, up and down: brightness; Shift for tens).

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Slider } from './Slider.tsx';
import './pickers.css';

type Hsv = [h: number, s: number, v: number];

const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);

export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
  return [h, max === 0 ? 0 : (d / max) * 100, max * 100];
}

export function hsvToHex([h, s, v]: Hsv): string {
  const [sat, val] = [s / 100, v / 100];
  const part = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((val - val * sat * Math.max(0, Math.min(k, 4 - k, 1))) * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${part(5)}${part(3)}${part(1)}`;
}

const HUES = 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)';
const clamp = (n: number) => Math.min(100, Math.max(0, n));

/** Quick picks under the picker: bright and calm colours that glow well. */
export const SWATCHES = ['#2563eb', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#0d9488', '#0891b2', '#64748b'];

export function ColourPicker({ value, onChange, label, swatches = SWATCHES }: { value: string; onChange(hex: string): void; label: string; swatches?: readonly string[] }) {
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const [typed, setTyped] = useState<string | undefined>();
  const square = useRef<HTMLDivElement>(null);
  // Another source changed the colour: follow it, but keep the hue a grey has lost
  useEffect(() => {
    setHsv((current) => {
      if (hsvToHex(current).toLowerCase() === value.toLowerCase()) return current;
      const next = hexToHsv(value);
      return next[1] === 0 || next[2] === 0 ? [current[0], next[1], next[2]] : next;
    });
  }, [value]);
  const move = (next: Hsv) => {
    setHsv(next);
    setTyped(undefined);
    onChange(hsvToHex(next));
  };
  const point = (e: PointerEvent) => {
    const r = square.current!.getBoundingClientRect();
    move([hsv[0], clamp(((e.clientX - r.left) / r.width) * 100), clamp(100 - ((e.clientY - r.top) / r.height) * 100)]);
  };
  const key = (e: KeyboardEvent) => {
    const by = e.shiftKey ? 10 : 1;
    const [h, s, v] = hsv;
    const next: Record<string, Hsv> = { ArrowLeft: [h, clamp(s - by), v], ArrowRight: [h, clamp(s + by), v], ArrowUp: [h, s, clamp(v + by)], ArrowDown: [h, s, clamp(v - by)], Home: [h, 0, v], End: [h, 100, v] };
    if (!(e.key in next)) return;
    e.preventDefault();
    move(next[e.key]!);
  };
  const hex = hsvToHex(hsv);
  return (
    <div className="cp" role="group" aria-label={label}>
      <div
        ref={square}
        className="cp-square"
        style={{ '--hue': `hsl(${hsv[0]} 100% 50%)` } as CSSProperties}
        role="slider"
        tabIndex={0}
        aria-label={`${label}: saturation and brightness`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv[1])}
        aria-valuetext={`Saturation ${Math.round(hsv[1])}%, brightness ${Math.round(hsv[2])}%`}
        onKeyDown={key}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          point(e);
        }}
        onPointerMove={(e) => e.buttons && point(e)}
      >
        <span className="cp-puck" style={{ left: `${hsv[1]}%`, top: `${100 - hsv[2]}%`, background: hex }} aria-hidden="true" />
      </div>
      <Slider bare label={`${label}: hue`} value={Math.round(hsv[0])} min={0} max={359} track={HUES} format={(v) => `${v} degrees`} onChange={(h) => move([h, hsv[1], hsv[2]])} />
      <div className="cp-row">
        <span className="cp-now" style={{ background: hex }} aria-hidden="true" />
        <input
          className="cp-hex"
          type="text"
          aria-label={`${label}: hex`}
          spellCheck={false}
          maxLength={7}
          value={typed ?? hex}
          onChange={(e) => {
            const v = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`;
            setTyped(v);
            if (isHex(v)) {
              setHsv(hexToHsv(v));
              onChange(v.toLowerCase());
            }
          }}
          onBlur={() => setTyped(undefined)}
        />
      </div>
      <div className="cp-swatches">
        {swatches.map((c) => (
          <button key={c} type="button" className="cp-swatch" style={{ background: c }} aria-label={c} aria-pressed={c === hex.toLowerCase()} title={c} onClick={() => move(hexToHsv(c))} />
        ))}
      </div>
    </div>
  );
}

/** A swatch that opens the picker below it in place (no floating box to clip), for the colour it shows. */
export function ColourButton({ value, onChange, label, className = '', children }: { value: string; onChange(hex: string): void; label: string; className?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // Esc closes only the picker: preventDefault keeps the dialog around it from closing too
  const esc = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(false);
    button.current?.focus();
  };
  return (
    <>
      <button ref={button} type="button" className={`btn colour-button ${className}`} aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>
        <span className="colour-chip" style={{ background: value }} aria-hidden="true" />
        {children}
      </button>
      {open && (
        <div className="cp-slot" onKeyDown={esc}>
          <ColourPicker value={value} onChange={onChange} label={label} />
        </div>
      )}
    </>
  );
}
