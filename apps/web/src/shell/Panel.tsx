// The right panel: what the selected note or the canvas holds (details, comments, history, tasks,
// changes), as tabs. The page fills a tab with `<InPanel tab>`; ⌘. opens and closes it.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Activity, History, Info, ListTodo, MessageSquare, X, type LucideIcon } from 'lucide-react';
import { ResizeHandle } from '../ui/ResizeHandle.tsx';
import { MOTION, SLIDE_MS, slideSlot, stopSlide } from '../motion.ts';
import { useShell } from './context.tsx';
import { BadgeMark, badgeText } from './BadgeMark.tsx';
import { PANEL_TABS, SIZES, type PanelTab } from './frame.ts';
import { modKey } from './PageHead.tsx';
import type { Badge } from './types.ts';

const titleOf = (id: PanelTab) => PANEL_TABS.find((t) => t.id === id)!.title;
const ICONS: Record<PanelTab, LucideIcon> = { details: Info, tasks: ListTodo, comments: MessageSquare, history: History, changes: Activity };
const NOUNS: Partial<Record<PanelTab, string>> = { changes: 'changed since you last looked', tasks: 'late and yours' };

/** A tab's tooltip: its live numbers (the page's hint, else its badge in words); with the label hidden, the name leads. */
function tipOf(id: PanelTab, hint: string | undefined, badge: Badge, iconsOnly: boolean) {
  const n = typeof badge === 'object' ? badge.count : typeof badge === 'number' ? badge : 0;
  const stat = hint ?? (n > 0 && NOUNS[id] ? `${n} ${NOUNS[id]}` : undefined);
  return !stat ? titleOf(id) : iconsOnly ? `${titleOf(id)}: ${stat}` : stat;
}

function onTabKeys(e: KeyboardEvent<HTMLElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const at = tabs.indexOf(document.activeElement as HTMLButtonElement);
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  e.preventDefault();
  tabs[next]?.focus();
  tabs[next]?.click();
}

const SLACK = 8;

/** Icons only when the labelled tabs don't fit the strip; hidden labels stay in the DOM, so their width is known in both modes. */
function useIconsOnly(strip: RefObject<HTMLDivElement | null>, on: boolean, tabsKey: string) {
  const [iconsOnly, setIconsOnly] = useState(false);
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    const fit = () => {
      const tabs = [...el.querySelectorAll<HTMLElement>('[role="tab"]')];
      const css = getComputedStyle(el);
      const gap = parseFloat(css.columnGap) || 0;
      const room = el.clientWidth - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0);
      const hidden = el.classList.contains('is-icons');
      // Tabs share the strip (flex: 1), so their own width says nothing: add up what is inside them
      const need = tabs.reduce((sum, t) => {
        const label = t.querySelector<HTMLElement>('.panel-tab-label');
        const tcss = getComputedStyle(t);
        const inner = (parseFloat(tcss.columnGap) || 0) * Math.max(0, t.children.length - 1 - (hidden ? 1 : 0));
        const parts = [...t.children].reduce((s, c) => s + (hidden && c === label ? label.scrollWidth + (parseFloat(tcss.columnGap) || 0) : c.getBoundingClientRect().width), 0);
        return sum + (parseFloat(tcss.paddingLeft) || 0) + (parseFloat(tcss.paddingRight) || 0) + parts + inner;
      }, gap * Math.max(0, tabs.length - 1));
      // Slack on the way back, so an edge width can't flip it to and fro
      setIconsOnly((was) => (was ? need > room - SLACK : need > room));
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    el.querySelectorAll('[role="tab"]').forEach((t) => watch.observe(t));
    return () => watch.disconnect();
  }, [strip, on, tabsKey]);
  return on && iconsOnly;
}

export function Panel() {
  const shell = useShell();
  const tab = shell.tab!;
  const leaving = shell.panelLeaving;
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setEntering(false), MOTION.base + 100);
    return () => clearTimeout(t);
  }, []);
  // The page makes room as the panel comes in, and takes it back as it goes
  useLayoutEffect(() => {
    if (!box.current || !panel.current) return;
    if (leaving) slideSlot(box.current, panel.current, false, SLIDE_MS);
    else if (entering) slideSlot(box.current, panel.current, true, SLIDE_MS);
    else stopSlide(box.current);
  }, [leaving]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = titleOf(tab);
  const strip = useRef<HTMLDivElement>(null);
  const iconsOnly = useIconsOnly(strip, shell.tabs.length > 1, shell.tabs.join());
  return (
    <div ref={box} className="shell-side shell-right" style={{ width: shell.frame.size.panel }} inert={leaving}>
      <ResizeHandle edge="left" width={shell.frame.size.panel} {...SIZES.panel} onWidth={(w) => shell.setSize('panel', w)} />
      <aside ref={panel} className={`panel ${leaving ? 'is-leaving' : entering ? 'is-entering' : ''}`} data-panel={tab} aria-label="Panel" tabIndex={-1}>
        <section className="panel-tab" aria-label={title}>
          <header className="panel-head">
            <h2 className="panel-subject" data-title={title} ref={shell.slotRef('panel-subject')} />
            <div className="panel-actions" ref={shell.slotRef('panel-actions')} />
            <button className="icon" title={`Close the panel (${modKey}.)`} aria-label="Close the panel" onClick={() => (shell.closePanel(), shell.focusMain())}>
              <X size={15} />
            </button>
          </header>
          {shell.tabs.length > 1 && (
            <div ref={strip} className={`panel-tabs ${iconsOnly ? 'is-icons' : ''}`} role="tablist" aria-label="Panel" data-tour="panel-tabs" onKeyDown={onTabKeys}>
              {shell.tabs.map((id) => {
                const badge = shell.badges[id];
                const Icon = ICONS[id];
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    data-tour={`tab-${id}`}
                    aria-selected={id === tab}
                    aria-label={`${titleOf(id)}${badgeText(badge, NOUNS[id])}`}
                    tabIndex={id === tab ? 0 : -1}
                    title={tipOf(id, shell.hints[id], badge, iconsOnly)}
                    className={id === tab ? 'is-on' : ''}
                    onClick={() => shell.openPanel(id)}
                  >
                    <Icon size={14} aria-hidden />
                    <span className="panel-tab-label">{titleOf(id)}</span>
                    <BadgeMark badge={badge} />
                  </button>
                );
              })}
            </div>
          )}
          <div className="panel-body" ref={shell.slotRef('panel')} />
        </section>
      </aside>
    </div>
  );
}
