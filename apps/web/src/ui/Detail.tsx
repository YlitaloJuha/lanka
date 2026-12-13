// Detail popovers: a piece of UI info (a state, a date, a person, a count, a badge, sync) explains itself in full.
// They open on hover after a moment and at once on keyboard focus, close on leave, a press, blur or Esc, and describe
// what they belong to (`aria-describedby`). After one shows, its neighbours show at once until the pointer rests off
// them for a moment (`GROUP_MS`).

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { LastEdit } from '@lanka/core';
import { formatFullDay, relativeDay, relativeTime, whenWords } from './dates.ts';
import { usePopover } from './usePopover.ts';

export const DETAIL_DELAY_MS = 500;
export const GROUP_MS = 500;

let showing = 0;
let warmUntil = 0;
/** One shows, or one just closed: the next shows at once. */
const warm = () => showing > 0 || performance.now() < warmUntil;

type Side = 'bottom' | 'top' | 'right';

/** `el` sits in another detail inside `box`. */
const innerOf = (el: EventTarget, box: Element) => el instanceof Element && el.closest('.lk-detail') !== box;

/** Puts the popover beside its anchor, on `side` if there is room, inside the window. */
function place(tip: HTMLElement, anchor: DOMRect, side: Side) {
  const gap = 6;
  const edge = 8;
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let x: number;
  let y: number;
  let from: Side = side;
  if (side === 'right' && anchor.right + gap + w <= vw - edge) {
    x = anchor.right + gap;
    y = anchor.top + anchor.height / 2 - h / 2;
  } else {
    from = side === 'top' ? (anchor.top - gap - h >= edge ? 'top' : 'bottom') : anchor.bottom + gap + h <= vh - edge ? 'bottom' : 'top';
    x = anchor.left + anchor.width / 2 - w / 2;
    y = from === 'bottom' ? anchor.bottom + gap : anchor.top - gap - h;
  }
  x = Math.min(vw - edge - w, Math.max(edge, x));
  y = Math.min(vh - edge - h, Math.max(edge, y));
  tip.style.left = `${Math.round(x)}px`;
  tip.style.top = `${Math.round(y)}px`;
  tip.dataset.side = from;
  // It grows out of what it explains
  tip.style.transformOrigin = `${Math.round(Math.min(w, Math.max(0, anchor.left + anchor.width / 2 - x)))}px ${from === 'top' ? `${h}px` : from === 'bottom' ? '0px' : '50%'}`;
}

export interface DetailProps {
  /** What the popover says. Nothing: no popover. */
  tip: ReactNode;
  children: ReactNode;
  className?: string;
  /** The info itself takes focus (it has no button of its own inside). */
  tabbable?: boolean;
  side?: Side;
  /** For a screen reader, when the info is only an icon. */
  label?: string;
  role?: string;
  style?: CSSProperties;
}

/** Info with its detail popover. The info's own button or link, if it has one, keeps its click; the popover only explains. */
export function Detail({ tip, children, className, tabbable, side = 'bottom', label, role, style }: DetailProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [quick, setQuick] = useState(false);
  const tipRef = useRef<HTMLDivElement>(null);
  const box = usePopover<HTMLSpanElement>(open, setOpen, tipRef, { refocus: false, grow: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const described = useRef<Element>(undefined);

  const show = (now: boolean) => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (now || warm()) {
      setQuick(warm());
      setOpen(true);
    } else
      timer.current = setTimeout(() => {
        timer.current = undefined;
        setQuick(warm());
        setOpen(true);
      }, DETAIL_DELAY_MS);
  };
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    setOpen(false);
  };
  const armed = () => timer.current !== undefined;

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    showing++;
    return () => {
      showing--;
      warmUntil = performance.now() + GROUP_MS;
    };
  }, [open]);
  useLayoutEffect(() => {
    const tipEl = tipRef.current;
    const anchor = box.current;
    if (!open || !tipEl || !anchor) return;
    place(tipEl, anchor.getBoundingClientRect(), side);
  }, [open, side, box, tip]);
  // The focused button or link inside is what the popover describes
  useEffect(() => {
    const el = described.current;
    if (!open || !el || el === box.current) return;
    const had = el.getAttribute('aria-describedby');
    el.setAttribute('aria-describedby', had ? `${had} ${id}` : id);
    return () => {
      if (had) el.setAttribute('aria-describedby', had);
      else el.removeAttribute('aria-describedby');
    };
  }, [open, id, box]);

  if (tip == null || tip === false || tip === '') return <>{children}</>;
  // A popover over a dialog has to be inside it (the top layer)
  const host = box.current?.closest('dialog[open]') ?? document.body;
  return (
    <span
      ref={box}
      className={`lk-detail ${className ?? ''}`}
      style={style}
      tabIndex={tabbable ? 0 : undefined}
      role={role ?? (label ? 'img' : undefined)}
      aria-label={label}
      aria-describedby={open && tabbable ? id : undefined}
      onPointerOver={(e) => {
        if (e.pointerType !== 'mouse') return;
        // A detail inside this one (a count on a row) speaks for itself
        if (innerOf(e.target, e.currentTarget)) hide();
        else if (!open && !armed()) show(false);
      }}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={(e) => {
        if (!e.target.matches(':focus-visible') || innerOf(e.target, e.currentTarget)) return;
        described.current = e.target;
        show(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hide();
      }}
    >
      {children}
      {open &&
        createPortal(
          <div ref={tipRef} id={id} role="tooltip" className={`lk-tip${quick ? ' is-quick' : ''}`}>
            {tip}
          </div>,
          host,
        )}
    </span>
  );
}

// --- What goes in one ---

/** A detail popover's body: a head line (icon, title, an aside on the right), a line under it, label and value rows, a note. */
export function DetailCard({ icon, title, aside, sub, rows, children }: { icon?: ReactNode; title: ReactNode; aside?: ReactNode; sub?: ReactNode; rows?: [ReactNode, ReactNode][]; children?: ReactNode }) {
  return (
    <>
      <div className="lk-tip-head">
        {icon}
        <b>{title}</b>
        {aside && <span className="lk-tip-aside">{aside}</span>}
      </div>
      {sub && <div className="lk-tip-sub">{sub}</div>}
      {!!rows?.length && (
        <dl className="lk-tip-rows">
          {rows.map(([k, v], i) => (
            <div key={i}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {children && <p className="lk-tip-note">{children}</p>}
    </>
  );
}

/** A moment: what happened, then the date and time in full and how long ago. */
export function WhenCard({ at, what }: { at: string | number | Date; what?: ReactNode }) {
  const w = whenWords(at);
  return <DetailCard title={what ?? w.relative} aside={what ? w.relative : undefined} sub={w.full} />;
}

/** A calendar day (a due or start date): the day in full and how far off it is. */
export function DayCard({ day, what, late }: { day: string; what: ReactNode; late?: boolean }) {
  return <DetailCard title={what} aside={<span className={late ? 'is-late' : undefined}>{relativeDay(day)}</span>} sub={formatFullDay(day)} />;
}

/** A relative time (3 hours ago) whose popover gives the moment in full. Inside a button or link: `tabbable={false}`. */
export function When({ at, what, className, tabbable = true }: { at?: string | number | Date; what?: ReactNode; className?: string; tabbable?: boolean }) {
  if (at == null) return <>—</>;
  return (
    <Detail tip={<WhenCard at={at} {...(what ? { what } : {})} />} tabbable={tabbable} {...(className ? { className } : {})}>
      <time dateTime={new Date(at).toISOString()}>{relativeTime(at)}</time>
    </Detail>
  );
}

/** A last edit as label and value rows: who and how long ago, what changed (`withLabel`: and on which note), the moment in full. */
export function editRows(e: LastEdit, withLabel = true): [ReactNode, ReactNode][] {
  const w = whenWords(e.at);
  const what = withLabel ? (e.what === 'Edited' ? `Edited “${e.label}”` : `“${e.label}”: ${e.what.charAt(0).toLowerCase()}${e.what.slice(1)}`) : e.what;
  return [
    ['Last edit', `${e.by}, ${w.relative}`],
    ['Changed', what],
    ['At', w.full],
  ];
}
