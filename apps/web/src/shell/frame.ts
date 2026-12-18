// The frame's own state per browser (`lanka.frame`): whether the right panel and the floating Assistant show, the panel's tab, and the sizes.

import { useCallback, useEffect, useState } from 'react';

/** The right panel's tabs: a note's (details, history), the canvas's (tasks, changes), both (comments). */
export type PanelTab = 'details' | 'comments' | 'history' | 'tasks' | 'changes';

export const PANEL_TABS: { id: PanelTab; title: string }[] = [
  { id: 'details', title: 'Details' },
  { id: 'tasks', title: 'Tasks' },
  { id: 'comments', title: 'Comments' },
  { id: 'history', title: 'History' },
  { id: 'changes', title: 'Changes' },
];

export interface Frame {
  collapsed?: boolean;
  panel: boolean;
  /** As last picked; a page without it shows its twin (`tabFor`). */
  tab: PanelTab;
  /** Keep existing open/closed preferences and remember a minimized chat. */
  assistant: boolean | 'collapsed';
  sessionsCollapsed?: boolean;
  /** `list`: the Assistant's chat list beside an open chat; `assistant`: the floating window’s height. */
  size: { sidebar: number; panel: number; list: number; assistant: number; assistantWidth: number };
}

const KEY = 'lanka.frame';
/** The IDE-style frame's keys, before 2026-11-27. */
const OLD_KEYS = ['lanka.layout', 'lanka.tourLayout'];

export const SIZES = {
  sidebar: { initial: 248, min: 200, max: 400 },
  panel: { initial: 376, min: 300, max: 640 },
  list: { initial: 232, min: 168, max: 420 },
  assistant: { initial: 560, min: 248, max: 960 },
  assistantWidth: { initial: 934, min: 340, max: 1440 },
} as const;

const DEFAULT: Frame = { panel: false, tab: 'tasks', assistant: false, size: { sidebar: SIZES.sidebar.initial, panel: SIZES.panel.initial, list: SIZES.list.initial, assistant: SIZES.assistant.initial, assistantWidth: SIZES.assistantWidth.initial } };

const isTab = (t: unknown): t is PanelTab => PANEL_TABS.some((x) => x.id === t);
const clamp = (n: unknown, s: { initial: number; min: number; max: number }) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.min(s.max, Math.max(s.min, n))) : s.initial;
const sizesOf = (raw: { sidebar?: unknown; panel?: unknown; list?: unknown; assistant?: unknown; assistantWidth?: unknown } | undefined): Frame['size'] => ({
  sidebar: clamp(raw?.sidebar, SIZES.sidebar),
  panel: clamp(raw?.panel, SIZES.panel),
  list: clamp(raw?.list, SIZES.list),
  assistant: clamp(raw?.assistant, SIZES.assistant),
  assistantWidth: clamp(raw?.assistantWidth, SIZES.assistantWidth),
});

const TWINS: Partial<Record<PanelTab, PanelTab>> = { details: 'tasks', tasks: 'details', history: 'changes', changes: 'history' };

/** The tab to show from those the page has: the one picked, its twin for the other subject, else the first. */
export function tabFor(want: PanelTab, present: PanelTab[]): PanelTab | undefined {
  if (present.includes(want)) return want;
  const twin = TWINS[want];
  return twin && present.includes(twin) ? twin : present[0];
}

/** The old layout's widths, and its right-hand canvas window as the panel's tab. */
function fromOldLayout(raw: string): Frame {
  const old = JSON.parse(raw) as { open?: Record<string, unknown>; size?: Record<string, unknown>; hidden?: boolean } | null;
  const right = old?.open?.right === 'features' ? 'tasks' : old?.open?.right;
  const tab = isTab(right) ? right : undefined;
  return { panel: !!tab && !old?.hidden, tab: tab ?? DEFAULT.tab, assistant: false, size: sizesOf({ sidebar: old?.size?.left, panel: old?.size?.right, list: old?.size?.list }) };
}

export function readFrame(): Frame {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Frame> | null;
    if (saved) return {
      ...(saved.collapsed === true ? { collapsed: true } : {}),
      ...(saved.sessionsCollapsed === true ? { sessionsCollapsed: true } : {}),
      panel: !!saved.panel,
      tab: isTab(saved.tab) ? saved.tab : DEFAULT.tab,
      assistant: saved.assistant === 'collapsed' ? 'collapsed' : saved.assistant === true,
      size: sizesOf(saved.size),
    };
  } catch {
    // a damaged entry: start over
  }
  let frame = structuredClone(DEFAULT);
  try {
    const old = localStorage.getItem(OLD_KEYS[0]!);
    if (old) frame = fromOldLayout(old);
  } catch {
    // a damaged old layout: the defaults
  }
  for (const k of OLD_KEYS) localStorage.removeItem(k);
  localStorage.setItem(KEY, JSON.stringify(frame));
  return frame;
}

export function useFrame() {
  const [frame, setFrame] = useState(readFrame);
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(frame));
  }, [frame]);
  const update = useCallback((fn: (f: Frame) => Frame) => setFrame(fn), []);
  return [frame, update] as const;
}
