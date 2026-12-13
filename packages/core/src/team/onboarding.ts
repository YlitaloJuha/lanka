// Getting started: the steps a new person's checklist ticks off by itself, and the one-time tips. Kept per person on the
// server (`user_pref` key `onboarding`), so every browser agrees.

import type { TourState } from './tour.ts';

export const ONBOARDING_STEPS = [
  { id: 'canvas', title: 'Open a canvas', hint: 'Start one blank or from a template, or open one from the sidebar.' },
  { id: 'tour', title: 'Take the tour', hint: 'Help → Take the tour: two minutes, every part of Lanka and what your AI agent can do.' },
  { id: 'note', title: 'Write a note', hint: 'Double-click empty space, type, then press Esc.' },
  { id: 'diagram', title: 'Edit a diagram', hint: 'Click a shape in a diagram: rename it, reshape it or give it an icon.' },
  { id: 'track', title: 'Give something a state', hint: 'Select a note and press S: a state, an owner and a due date.' },
  { id: 'features', title: 'Open Tasks', hint: 'The panel (⌘.) lists what the canvas tracks. Click a row to see it.' },
  { id: 'comment', title: 'Comment on a note', hint: 'The speech bubble in a note’s header. Type @ to mention someone.' },
  { id: 'changes', title: 'See what changed', hint: 'Changes, in the panel: what others changed since you last looked.' },
  { id: 'ask', title: 'Ask an agent', hint: 'Assistant, in the sidebar: write to your AI assistant about a canvas.' },
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]['id'];
export const isOnboardingStep = (s: unknown): s is OnboardingStep => ONBOARDING_STEPS.some((x) => x.id === s);

/** The one-time tips, each shown once until "Got it". */
export const TIPS = ['canvas', 'select', 'diagram', 'features', 'changes', 'comments', 'agents'] as const;
export type TipId = (typeof TIPS)[number];
export const isTip = (s: unknown): s is TipId => (TIPS as readonly unknown[]).includes(s);

export interface OnboardingState {
  done: OnboardingStep[];
  /** Tips already seen. */
  tips: TipId[];
  /** The checklist is put away. */
  hidden: boolean;
  /** No more tips. */
  tipsOff: boolean;
  /** The interface tour: where they are, or how it ended. None: not offered yet. */
  tour?: TourState;
}

export interface OnboardingPatch {
  done?: OnboardingStep[];
  tips?: TipId[];
  hidden?: boolean;
  tipsOff?: boolean;
  /** Show the tips again from the start. */
  resetTips?: boolean;
  tour?: TourState;
}

export const EMPTY_ONBOARDING: OnboardingState = { done: [], tips: [], hidden: false, tipsOff: false };

