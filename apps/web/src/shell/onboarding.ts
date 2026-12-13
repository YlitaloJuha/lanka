// Getting started in the browser: the person's steps and tips (from the server, shared by their browsers), and
// `markStep` / `seenTip`, which the app calls where things happen. Changes go to the server in small batches.

import { useSyncExternalStore } from 'react';
import type { OnboardingPatch, OnboardingState, OnboardingStep, TipId, TourState } from '@lanka/core';

let state: OnboardingState | undefined;
const subs = new Set<() => void>();
const emit = () => subs.forEach((cb) => cb());

let pending: OnboardingPatch = {};
let timer: ReturnType<typeof setTimeout> | undefined;

let sends = 0;
async function send(patch: OnboardingPatch): Promise<void> {
  const mine = ++sends;
  const res = await fetch('/api/me/onboarding', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }).catch(() => undefined);
  if (res?.ok) {
    const fresh = (await res.json()) as OnboardingState;
    // An older answer, or changes still waiting to go: what this browser has is newer
    if (mine === sends && !Object.keys(pending).length) {
      // Steps and tips only grow: one this browser knows never comes back from an answer that missed it
      state = state ? { ...fresh, tips: [...new Set([...fresh.tips, ...state.tips])], done: [...new Set([...fresh.done, ...state.done])] } : fresh;
      emit();
    }
  }
}

/** Leaving or reloading the page: what waits goes now. */
function flush() {
  if (!Object.keys(pending).length) return;
  clearTimeout(timer);
  const body = JSON.stringify(pending);
  pending = {};
  void fetch('/api/me/onboarding', { method: 'PUT', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', flush);

function queue(patch: OnboardingPatch) {
  pending = {
    ...pending,
    ...patch,
    ...(patch.done ? { done: [...new Set([...(pending.done ?? []), ...patch.done])] } : {}),
    ...(patch.tips ? { tips: [...new Set([...(pending.tips ?? []), ...patch.tips])] } : {}),
  };
  clearTimeout(timer);
  timer = setTimeout(() => {
    const p = pending;
    pending = {};
    void send(p);
  }, 400);
}

export async function loadOnboarding(): Promise<OnboardingState | undefined> {
  const res = await fetch('/api/me/onboarding').catch(() => undefined);
  state = res?.ok ? ((await res.json()) as OnboardingState) : undefined;
  emit();
  return state;
}

export const useOnboarding = () =>
  useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => state,
  );

export const onboardingNow = () => state;

export interface TaskTarget {
  canvasId: string;
  nodeId: string;
  key: string;
  label: string;
}

export interface ImpactSource extends TaskTarget {
  fromReview?: boolean;
}

/** A note in a canvas to show: by id, with a shape in it, a label for the spotlight's chip (else its title), a comment thread or a page. */
export interface NoteTarget {
  nodeId: string;
  review?: boolean;
  itemKey?: string;
  /** Previous tasks, empty when starting a trace. */
  trace?: TaskTarget[];
  /** The original requirement stays fixed while its impact is viewed on other canvases. */
  impact?: ImpactSource;
  shape?: string;
  label?: string;
  thread?: string;
  /** The page to turn to, from 0. */
  page?: number;
}
/** A "Show me" waiting for its canvas: the note to bring into view there, by title or by id. */
export type NoteToShow = { canvasId: string; title: string } | ({ canvasId: string } & NoteTarget);
let showing: NoteToShow | undefined;
const showSubs = new Set<() => void>();

export function showNote(canvasId: string, target: string | NoteTarget) {
  showing = typeof target === 'string' ? { canvasId, title: target } : { canvasId, ...target };
  showSubs.forEach((cb) => cb());
}

export function showTask({ canvasId, nodeId, key, label }: TaskTarget, trace?: TaskTarget[]) {
  showNote(canvasId, { nodeId, itemKey: key, label, ...(key ? { shape: key.slice(key.indexOf(':') + 1) } : {}), ...(trace ? { trace } : {}) });
}

export function showImpact(source: ImpactSource, target: TaskTarget = source) {
  showNote(target.canvasId, { nodeId: target.nodeId, itemKey: target.key, label: target.label, trace: [], impact: source });
}

export function noteShown() {
  showing = undefined;
  showSubs.forEach((cb) => cb());
}

export const useShowNote = () =>
  useSyncExternalStore(
    (cb) => (showSubs.add(cb), () => void showSubs.delete(cb)),
    () => showing,
  );

/** The header menu the tour holds open at its stop, and the item it points at. */
export type TourMenu = { menu: 'lanka' | 'inbox'; item?: string };
let tourMenu: TourMenu | undefined;
const menuSubs = new Set<() => void>();

export function setTourMenu(next: TourMenu | undefined) {
  if (tourMenu?.menu === next?.menu && tourMenu?.item === next?.item) return;
  tourMenu = next;
  menuSubs.forEach((cb) => cb());
}

export const useTourMenu = () =>
  useSyncExternalStore(
    (cb) => (menuSubs.add(cb), () => void menuSubs.delete(cb)),
    () => tourMenu,
  );

/** A checklist step happened (once per person; later calls do nothing). */
export function markStep(step: OnboardingStep) {
  if (!state || state.done.includes(step)) return;
  state = { ...state, done: [...state.done, step] };
  emit();
  queue({ done: [step] });
}

export function seenTip(tip: TipId) {
  if (!state || state.tips.includes(tip)) return;
  state = { ...state, tips: [...state.tips, tip] };
  emit();
  queue({ tips: [tip] });
}

export function setTipsOff(tipsOff: boolean) {
  if (!state) return;
  state = { ...state, tipsOff };
  emit();
  queue({ tipsOff });
}

/** The interface tour: a stop, or how it ended (Tour.tsx). */
export function setTour(tour: TourState) {
  if (!state) return;
  state = { ...state, tour };
  emit();
  queue({ tour });
}

/** Starts the interface tour from its first stop (the offer, Help, the Lanka menu). */
export const startTour = () => setTour({ at: 0 });

export function resetTips() {
  if (!state) return;
  state = { ...state, tips: [], tipsOff: false };
  emit();
  queue({ resetTips: true });
}
