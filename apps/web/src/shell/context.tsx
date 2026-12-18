// The shell's state for everything inside it: the right panel and its tabs, the page header's slots, badges, the
// command palette and the inbox.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useProjects } from '../data/library.ts';
import { SLIDE_MS } from '../motion.ts';
import { PANEL_TABS, tabFor, useFrame, type Frame, type PanelTab } from './frame.ts';
import type { Badge, ShellContext } from './types.ts';

export interface ShellApi {
  ctx: ShellContext;
  frame: Frame;
  toggleSidebar(): void;
  /** The tabs the page offers now, in order. */
  tabs: PanelTab[];
  /** The tab the panel shows (or would, opened). */
  tab: PanelTab | undefined;
  panelOpen: boolean;
  /** Closed a moment ago: it plays out. */
  panelLeaving: boolean;
  /** The panel at `tab` (or as it was); `focus` moves focus into it. */
  openPanel(tab?: PanelTab, focus?: boolean): void;
  closePanel(): void;
  togglePanel(focus?: boolean): void;
  /** The panel is open at this tab. */
  showing(tab: PanelTab): boolean;
  /** The floating Assistant; `focus` moves focus into it. */
  assistantOpen: boolean;
  openAssistant(focus?: boolean): void;
  collapseAssistant(): void;
  toggleSessions(): void;
  closeAssistant(): void;
  toggleAssistant(focus?: boolean): void;
  /** New answers, for the sidebar row. */
  assistantBadge: Badge;
  setAssistantBadge(badge: Badge): void;
  setSize(which: keyof Frame['size'], px: number): void;
  slot(name: string): HTMLElement | null;
  slotRef(name: string): (el: HTMLElement | null) => void;
  badges: Partial<Record<PanelTab, Badge>>;
  setBadge(tab: PanelTab, badge: Badge): void;
  /** A tab's live numbers in words, for its tooltip ("4 changes since you looked"). */
  hints: Partial<Record<PanelTab, string>>;
  setHint(tab: PanelTab, hint: string | undefined): void;
  /** Focus back on the page (the canvas when one is open). */
  focusMain(): void;
  /** ⌘K. */
  palette: boolean;
  setPalette(open: boolean): void;
  /** The bell's notifications. */
  inbox: boolean;
  setInbox(open: boolean): void;
  /** For `InPanel`: the page offers a tab while it's mounted. */
  offer(tab: PanelTab): () => void;
}

const Ctx = createContext<ShellApi | null>(null);

export function useShell(): ShellApi {
  const api = useContext(Ctx);
  if (!api) throw new Error('useShell outside the shell');
  return api;
}

/** The page's project is shared with a team (hosted): only there do items have assignees. */
export function useSharedProject(): boolean {
  const id = useShell().ctx.project?.id;
  return !!useProjects().find((p) => p.id === id)?.hosted;
}

export const focusMain = () => {
  const target = document.querySelector<HTMLElement>('.shell-page .lk-canvas') ?? document.querySelector<HTMLElement>('.shell-page main');
  if (target) target.focus({ preventScroll: true });
  else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
};

/** Focus into the panel: its `data-autofocus` element (waiting a moment for content that loads lazily), else its first
 *  control, else the panel itself. */
const focusPanel = (tries = 2) =>
  setTimeout(() => {
    const body = document.querySelector<HTMLElement>('[data-panel]');
    const auto = body?.querySelector<HTMLElement>('[data-autofocus]');
    if (!auto && tries > 0) return void focusPanel(tries - 1);
    const first = auto ?? body?.querySelector<HTMLElement>('.panel-body :is(input:not([type=hidden]), textarea, button, a[href], [tabindex]:not([tabindex="-1"]))');
    (first ?? body)?.focus({ preventScroll: true });
  }, tries === 2 ? 0 : 60);

const focusAssistant = (tries = 2) =>
  setTimeout(() => {
    const body = document.querySelector<HTMLElement>('[data-panel="assistant"]');
    const composer = body?.querySelector<HTMLElement>('[data-autofocus], textarea:not(:disabled)');
    const first = composer?.getClientRects().length ? composer : body?.querySelector<HTMLElement>('.assistant-body :is(input:not([type=hidden]), button, a[href], [tabindex]:not([tabindex="-1"]))');
    if (!first && tries > 0) return void focusAssistant(tries - 1);
    (first ?? body)?.focus({ preventScroll: true });
  }, tries === 2 ? 0 : 60);

export function ShellProvider({ ctx, children }: { ctx: ShellContext; children: ReactNode }) {
  const [frame, update] = useFrame();
  const [slots, setSlots] = useState<Record<string, HTMLElement | null>>({});
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const [badges, setBadges] = useState<Partial<Record<PanelTab, Badge>>>({});
  const [hints, setHints] = useState<Partial<Record<PanelTab, string>>>({});
  const [offered, setOffered] = useState<Partial<Record<PanelTab, number>>>({});
  const [assistantBadge, setAssistantBadge] = useState<Badge>(undefined);
  const [palette, setPalette] = useState(false);
  const [inbox, setInbox] = useState(false);

  const tabs = useMemo(() => PANEL_TABS.map((t) => t.id).filter((id) => (offered[id] ?? 0) > 0), [offered]);
  const tab = tabFor(frame.tab, tabs);
  const panelOpen = frame.panel && !!tab;

  // The panel plays out a moment after it closes
  const [leaving, setLeaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(panelOpen);
  if (wasOpen !== panelOpen) {
    setWasOpen(panelOpen);
    setLeaving(!panelOpen);
  }
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setLeaving(false), SLIDE_MS + 20);
    return () => clearTimeout(t);
  }, [leaving]);

  const offer = useCallback((id: PanelTab) => {
    setOffered((o) => ({ ...o, [id]: (o[id] ?? 0) + 1 }));
    return () => setOffered((o) => ({ ...o, [id]: (o[id] ?? 1) - 1 }));
  }, []);
  const openPanel = useCallback(
    (to?: PanelTab, focus = false) => {
      update((f) => ({ ...f, panel: true, tab: to ?? f.tab }));
      if (focus) focusPanel();
    },
    [update],
  );
  const closePanel = useCallback(() => update((f) => (f.panel ? { ...f, panel: false } : f)), [update]);
  const togglePanel = useCallback(
    (focus = false) => {
      if (panelOpen) {
        closePanel();
        if (focus) focusMain();
      } else openPanel(undefined, focus);
    },
    [panelOpen, openPanel, closePanel],
  );
  const assistantOpen = frame.assistant === true;
  const openAssistant = useCallback(
    (focus = false) => {
      update((f) => (f.assistant === true ? f : { ...f, assistant: true }));
      if (focus) focusAssistant();
    },
    [update],
  );
  const collapseAssistant = useCallback(() => update((f) => (f.assistant === true ? { ...f, assistant: 'collapsed' } : f)), [update]);
  const closeAssistant = useCallback(() => update((f) => (f.assistant ? { ...f, assistant: false } : f)), [update]);
  const toggleAssistant = useCallback(
    (focus = false) => {
      if (assistantOpen) {
        closeAssistant();
        if (focus) focusMain();
      } else openAssistant(focus);
    },
    [assistantOpen, openAssistant, closeAssistant],
  );
  const showing = useCallback((id: PanelTab) => panelOpen && tab === id, [panelOpen, tab]);
  const setSize = useCallback((which: keyof Frame['size'], px: number) => update((f) => ({ ...f, size: { ...f.size, [which]: px } })), [update]);
  const setBadge = useCallback((id: PanelTab, badge: Badge) => setBadges((b) => (b[id] === badge ? b : { ...b, [id]: badge })), []);
  const setHint = useCallback((id: PanelTab, hint: string | undefined) => setHints((h) => (h[id] === hint ? h : { ...h, [id]: hint })), []);
  const slotRef = useCallback((name: string) => {
    let fn = refs.current.get(name);
    if (!fn) {
      fn = (el: HTMLElement | null) => setSlots((s) => (s[name] === el ? s : { ...s, [name]: el }));
      refs.current.set(name, fn);
    }
    return fn;
  }, []);

  const api = useMemo<ShellApi>(
    () => ({
      ctx,
      frame,
      toggleSidebar: () => update((f) => ({ ...f, collapsed: !f.collapsed })),
      tabs,
      tab,
      panelOpen,
      panelLeaving: leaving,
      openPanel,
      closePanel,
      togglePanel,
      showing,
      assistantOpen,
      openAssistant,
      collapseAssistant,
      toggleSessions: () => update((f) => ({ ...f, sessionsCollapsed: !f.sessionsCollapsed })),
      closeAssistant,
      toggleAssistant,
      assistantBadge,
      setAssistantBadge,
      setSize,
      slot: (name) => slots[name] ?? null,
      slotRef,
      badges,
      setBadge,
      hints,
      setHint,
      focusMain,
      palette,
      setPalette,
      inbox,
      setInbox,
      offer,
    }),
    [ctx, frame, update, tabs, tab, panelOpen, leaving, openPanel, closePanel, togglePanel, showing, assistantOpen, openAssistant, collapseAssistant, closeAssistant, toggleAssistant, assistantBadge, setSize, slots, slotRef, badges, setBadge, hints, setHint, palette, inbox, offer],
  );
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

// --- Portals: pages fill the places the shell offers ---

/**
 * A tab of the right panel, offered while this is mounted. Its body renders only while the panel shows it; `actions`
 * go in the panel's header, `subject` names what it is about (default: the tab's title). `badge` shows on the tab
 * either way; `hint` is the tooltip's live numbers.
 */
export function InPanel({ tab, badge, hint, actions, subject, children }: { tab: PanelTab; badge?: Badge; hint?: string; actions?: ReactNode; subject?: ReactNode; children: ReactNode }) {
  const shell = useShell();
  const { offer, setBadge, setHint } = shell;
  useEffect(() => offer(tab), [tab, offer]);
  const badgeKey = typeof badge === 'object' ? `${badge.count}/${badge.unseen}` : badge;
  useEffect(() => {
    setBadge(tab, badge);
  }, [tab, badgeKey, setBadge]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setBadge(tab, undefined), [tab, setBadge]);
  useEffect(() => {
    setHint(tab, hint);
    return () => setHint(tab, undefined);
  }, [tab, hint, setHint]);
  const on = shell.tab === tab && (shell.panelOpen || shell.panelLeaving);
  const body = on ? shell.slot('panel') : null;
  const bar = on && actions ? shell.slot('panel-actions') : null;
  const head = on && subject ? shell.slot('panel-subject') : null;
  return (
    <>
      {body && createPortal(children, body)}
      {bar && createPortal(actions, bar)}
      {head && createPortal(subject, head)}
    </>
  );
}

/** The page header: `page` (after the project crumb: the page's own crumbs, title and tabs), `chips` (small states
 *  on its right) and `actions` (then, before the panel's button). */
export function ShellPortal({ slot, children }: { slot: 'page' | 'chips' | 'actions'; children: ReactNode }) {
  const el = useShell().slot(slot);
  return el ? createPortal(children, el) : null;
}

/**
 * The floating Assistant, filled by the Assistant while this is mounted: `children` show while it is open. `badge`
 * (new answers) shows on the sidebar row either way.
 */
export function InAssistant({ badge, children }: { badge?: Badge; children: ReactNode }) {
  const shell = useShell();
  const { setAssistantBadge } = shell;
  const badgeKey = typeof badge === 'object' ? `${badge.count}/${badge.unseen}` : badge;
  useEffect(() => {
    setAssistantBadge(badge);
  }, [badgeKey, setAssistantBadge]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setAssistantBadge(undefined), [setAssistantBadge]);
  const body = shell.frame.assistant ? shell.slot('assistant') : null;
  return body ? createPortal(children, body) : null;
}
