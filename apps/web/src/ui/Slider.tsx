// A slider of our own: a labelled track and thumb, with the keys the slider role promises (arrows, Page Up and Down, Home and End)
// and a drag. Styled with tokens, so it looks the same everywhere.

import { useId, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import './pickers.css';

export interface SliderProps {
  label: string;
  detail?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange(next: number): void;
  /** What the value reads as (default: the number). */
  format?(v: number): string;
  /** A track painted by the caller (a hue ramp). */
  track?: string;
  /** Without the label and value around it, for a slider inside another control. */
  bare?: boolean;
}

export function Slider({ label, detail, value, min, max, step = 1, onChange, format = String, track, bare }: SliderProps) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const set = (v: number) => onChange(Math.round(Math.min(max, Math.max(min, v)) / step) * step);
  const at = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const half = (box.current!.firstElementChild?.getBoundingClientRect().width ?? 0) / 2;
    set(min + ((e.clientX - r.left - half) / (r.width - 2 * half)) * (max - min));
  };
  const key = (e: KeyboardEvent) => {
    const big = step * 10;
    const next: Record<string, number> = { ArrowRight: value + step, ArrowUp: value + step, ArrowLeft: value - step, ArrowDown: value - step, PageUp: value + big, PageDown: value - big, Home: min, End: max };
    if (!(e.key in next)) return;
    e.preventDefault();
    set(next[e.key]!);
  };
  const part = ((value - min) / (max - min)) * 100;
  const control = (
    <div
      ref={box}
      className="slider"
      style={{ '--part': `${part}%`, '--at': part / 100, ...(track ? { '--track': track } : {}) } as CSSProperties}
      role="slider"
      tabIndex={0}
      aria-labelledby={bare ? undefined : id}
      aria-label={bare ? label : undefined}
      aria-describedby={detail ? `${id}-detail` : undefined}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={format(value)}
      onKeyDown={key}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        at(e);
      }}
      onPointerMove={(e) => e.buttons && at(e)}
    >
      <span className="slider-thumb" aria-hidden="true" />
    </div>
  );
  if (bare) return control;
  return (
    <div className="slider-row">
      <span><span id={id}>{label}</span>{detail && <span id={`${id}-detail`} className="slider-detail">{detail}</span>}</span>
      {control}
      <output>{format(value)}</output>
    </div>
  );
}
