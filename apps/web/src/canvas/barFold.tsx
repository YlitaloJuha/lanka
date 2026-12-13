// Floating bars (toolbar, selection bar) fold their tools into ⋯ a step at a time until they fit the canvas's width.

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Ellipsis, type LucideIcon } from 'lucide-react';
import { usePopover } from '../ui/usePopover.ts';

/**
 * The fold step at which `bar` fits its positioned parent, `left` and `right` px from its edges: 0 shows everything.
 * A `centred` bar moves right (`--shift`) when centring would put it within `left`.
 */
export function useFold(bar: RefObject<HTMLElement | null>, steps: number, { left = 14, right = 14, centred = false } = {}): number {
  const [fold, setFold] = useState(0);
  const shown = useRef(0);
  const asked = useRef(0);
  const needs = useRef<number[]>([]);
  const check = useRef(() => {});
  check.current = () => {
    const el = bar.current;
    const parent = el?.offsetParent as HTMLElement | null | undefined;
    if (!el || !parent || asked.current !== shown.current) return;
    const width = parent.clientWidth;
    const need = (needs.current[shown.current] = el.offsetWidth);
    if (centred) el.style.setProperty('--shift', `${Math.max(0, left - (width - need) / 2)}px`);
    let next = 0;
    while (next < steps && needs.current[next] !== undefined && needs.current[next]! > width - left - right) next++;
    if (next !== shown.current) setFold((asked.current = next));
  };
  useLayoutEffect(() => {
    shown.current = fold;
    check.current();
  });
  useLayoutEffect(() => {
    const el = bar.current;
    const parent = el?.offsetParent;
    if (!el || !parent) return;
    const ro = new ResizeObserver(() => check.current());
    ro.observe(el);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [bar]);
  return fold;
}

export type BarItem = { label: string; icon: LucideIcon; run(): void; disabled?: boolean; danger?: boolean; kbd?: string } | { group: string } | 'sep';

/** ⋯ on a floating bar: the tools that don't fit, in a menu at screen size, above the bar (`up`) or below it. */
export function BarMenu({ items, title, up }: { items: BarItem[]; title: string; up?: boolean }) {
  const [at, setAt] = useState<DOMRect>();
  const menu = useRef<HTMLDivElement>(null);
  const box = usePopover<HTMLSpanElement>(!!at, (open) => !open && setAt(undefined), menu);
  return (
    <span className="popover-wrap" ref={box}>
      <button
        className={`lk-tool icon-only ${at ? 'is-on' : ''}`}
        title={title}
        aria-label="More"
        aria-expanded={!!at}
        aria-haspopup="menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt((now) => (now ? undefined : r));
        }}
      >
        <Ellipsis size={16} />
      </button>
      {at && <FloatingMenu anchor={at} up={up} items={items} menu={menu} onDone={() => setAt(undefined)} />}
    </span>
  );
}

function FloatingMenu({ anchor, up, items, menu, onDone }: { anchor: DOMRect; up?: boolean; items: BarItem[]; menu: RefObject<HTMLDivElement | null>; onDone(): void }) {
  const [pos, setPos] = useState({ top: up ? anchor.top : anchor.bottom + 8, left: anchor.left });
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    const left = Math.max(8, Math.min(up ? anchor.right - w : anchor.left, window.innerWidth - w - 8));
    const above = anchor.top - 8 - h;
    const below = anchor.bottom + 8;
    const top = up ? (above >= 8 ? above : below) : below + h <= window.innerHeight - 8 ? below : above;
    setPos({ top: Math.max(8, Math.min(top, window.innerHeight - h - 8)), left });
  }, [anchor, up, menu]);
  return createPortal(
    <div ref={menu} className="popover lk-node-menu lk-bar-menu" role="menu" style={pos} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="menu-sep" />
        ) : 'group' in it ? (
          <div key={i} className="menu-group">
            {it.group}
          </div>
        ) : (
          <button
            key={i}
            className={`menu-item ${it.danger ? 'danger' : ''}`}
            role="menuitem"
            disabled={it.disabled}
            onClick={() => {
              onDone();
              it.run();
            }}
          >
            <it.icon size={15} /> {it.label}
            {it.kbd && <span className="menu-kbd">{it.kbd}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
