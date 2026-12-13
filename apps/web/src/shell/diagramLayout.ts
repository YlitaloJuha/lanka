// Diagram layout (per browser, Personalize): the lines of Ordered flowcharts, right angles (`elk`, Lines) or curves
// (`dagre`, Curves); the ids are kept from Mermaid's day, as they are stored.

import { useSyncExternalStore } from 'react';

export const DIAGRAM_LAYOUTS = [
  { id: 'elk', label: 'Lines' },
  { id: 'dagre', label: 'Curves' },
] as const;
export type DiagramLayout = (typeof DIAGRAM_LAYOUTS)[number]['id'];

const KEY = 'lanka.diagramLayout';
const listeners = new Set<() => void>();

export const diagramLayout = (): DiagramLayout => (localStorage.getItem(KEY) === 'dagre' ? 'dagre' : 'elk');

export function setDiagramLayout(layout: DiagramLayout) {
  localStorage.setItem(KEY, layout);
  listeners.forEach((l) => l());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useDiagramLayout = () => useSyncExternalStore(subscribe, diagramLayout, (): DiagramLayout => 'elk');
