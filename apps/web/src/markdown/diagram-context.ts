import { createContext } from 'react';
import type { DiagramBlock, DiagramEdit } from '@lanka/core';

/** Diagrams of the page being rendered, keyed by the line of their opening fence. */
export interface DiagramCtx {
  diagrams: Map<number, DiagramBlock>;
  editable: boolean;
  apply(block: DiagramBlock, edit: DiagramEdit): void;
  /** Which note the diagram is in, and its number there (from 1, across pages): shape keys are `<no>:<id>`. */
  place?(block: DiagramBlock): { nodeId: string; no: number } | undefined;
}

export const DiagramContext = createContext<DiagramCtx | null>(null);
