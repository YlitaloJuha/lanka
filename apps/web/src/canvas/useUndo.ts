import { useCallback, useEffect, useState } from 'react';
import type * as Y from 'yjs';
import { createUndoManager } from '@lanka/core';

/** Canvas undo stack; created in an effect so StrictMode's remount gets a live manager. An open note editor joins it
 *  (`joinEditor`): its typing is one step, ended when the editor closes. */
export function useUndo(doc: Y.Doc) {
  const [um, setUm] = useState<Y.UndoManager>();
  const [state, setState] = useState({ canUndo: false, canRedo: false });
  useEffect(() => {
    const m = createUndoManager(doc);
    const update = () => setState({ canUndo: m.canUndo(), canRedo: m.canRedo() });
    m.on('stack-item-added', update);
    m.on('stack-item-popped', update);
    m.on('stack-cleared', update);
    setUm(m);
    update();
    return () => m.destroy();
  }, [doc]);
  const joinEditor = useCallback(
    (origins: unknown[]) => {
      if (!um) return () => {};
      um.stopCapturing();
      for (const o of origins) um.addTrackedOrigin(o);
      return () => {
        for (const o of origins) um.removeTrackedOrigin(o);
        um.stopCapturing();
      };
    },
    [um],
  );
  return {
    manager: um,
    undo: () => um?.undo(),
    redo: () => um?.redo(),
    joinEditor,
    ...state,
  };
}
