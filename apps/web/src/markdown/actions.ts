import { createContext } from 'react';
import type { ImpactSource, TaskTarget } from '../shell/onboarding.ts';

/** What the canvas offers the notes it renders. */
export interface MarkdownActions {
  /** Shows a note; `fit`: zoom so the note fills the view (Show), instead of keeping the zoom. */
  openNode(id: string, opts?: { fit?: boolean }): void;
  traceTask?(nodeId: string, key: string, label: string, trail?: TaskTarget[], impact?: ImpactSource): void;
  /** URL for a path inside the canvas folder (relative image links). */
  assetUrl?(path: string): string;
}

export const MarkdownActionsContext = createContext<MarkdownActions | null>(null);
