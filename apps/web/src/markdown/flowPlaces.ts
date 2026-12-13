// A flowchart's Freeflow places, kept beside its note in the canvas doc (the note's `flows` field: diagram number →
// shape id → centre), so they sync and the Mermaid text stays clean. No entry: the diagram is Ordered.

import { useCallback, useContext, useEffect, useState } from 'react';
import { ORIGIN_CANVAS, cleanFlows, nodesMap, type FlowPlaces } from '@lanka/core';
import { CanvasContext } from '../editor/canvas-context.ts';

const FIELD = 'flows';

export interface FlowPlacesApi {
  places?: FlowPlaces;
  /** Sets the places (Freeflow) or drops them (Ordered): one undo step. Undefined where nothing may write. */
  set?(places: FlowPlaces | undefined): void;
}

/** The places of diagram `no` in note `nodeId`, live. */
export function useFlowPlaces(place: { nodeId: string; no: number } | undefined, canWrite: boolean): FlowPlacesApi {
  const doc = useContext(CanvasContext)?.doc;
  const nodeId = place?.nodeId;
  const no = place?.no;
  const read = useCallback(() => {
    if (!doc || nodeId === undefined || no === undefined) return undefined;
    return cleanFlows(nodesMap(doc).get(nodeId)?.get(FIELD))?.[String(no)];
  }, [doc, nodeId, no]);
  const [places, setPlaces] = useState(read);
  useEffect(() => {
    setPlaces(read);
    const node = doc && nodeId !== undefined ? nodesMap(doc).get(nodeId) : undefined;
    if (!node) return;
    let last = JSON.stringify(read() ?? null);
    const seen = (e: { keysChanged: Set<string> }) => {
      if (!e.keysChanged.has(FIELD)) return;
      const next = read();
      const key = JSON.stringify(next ?? null);
      if (key === last) return;
      last = key;
      setPlaces(next);
    };
    node.observe(seen);
    return () => node.unobserve(seen);
  }, [doc, nodeId, read]);
  const set = useCallback(
    (next: FlowPlaces | undefined) => {
      if (!doc || nodeId === undefined || no === undefined) return;
      const node = nodesMap(doc).get(nodeId);
      if (!node) return;
      const all = { ...cleanFlows(node.get(FIELD)) };
      if (next) all[String(no)] = next;
      else delete all[String(no)];
      doc.transact(() => (Object.keys(all).length ? node.set(FIELD, all) : node.delete(FIELD)), ORIGIN_CANVAS);
    },
    [doc, nodeId, no],
  );
  return { places, ...(canWrite && doc && place ? { set } : {}) };
}
