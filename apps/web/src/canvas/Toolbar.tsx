import { useRef } from 'react';
import { Redo2, SquareStack, Type, Undo2 } from 'lucide-react';
import { BarMenu, useFold } from './barFold.tsx';
import { LensBack, type LensWay } from './LensBack.tsx';

interface Props {
  /** The canvas around this one, when it sits in a shape. */
  way?: LensWay;
  /** Viewers get only the way back out of a shape. */
  readOnly?: boolean;
  onAdd(): void;
  /** A new canvas, inside this one, as a canvas note. */
  onAddCanvas(): void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
}

export function Toolbar(p: Props) {
  if (!p.readOnly) return <Bar {...p} />;
  if (!p.way) return null;
  return (
    <div className="lk-toolbar">
      <LensBack way={p.way} />
    </div>
  );
}

/** Narrow canvases: labels go first, then Canvas note, Undo and Redo move into ⋯. */
function Bar(p: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const fold = useFold(bar, 2);
  return (
    <div className={`lk-toolbar ${fold ? 'is-icons' : ''}`} ref={bar}>
      {p.way && <LensBack way={p.way} />}
      <button data-intent="create" className="lk-tool" onClick={p.onAdd} title="New Text Node (or double-click the canvas)">
        <Type size={15} /> Text
      </button>
      {fold < 2 ? (
        <>
          <button data-intent="create" className="lk-tool" onClick={p.onAddCanvas} title="A new canvas inside this one, as a note: click it to go in">
            <SquareStack size={15} /> Canvas note
          </button>
          <span className="lk-sep" />
          <button className="lk-tool icon-only" onClick={p.onUndo} disabled={!p.canUndo} title="Undo (⌘Z)">
            <Undo2 size={16} />
          </button>
          <button className="lk-tool icon-only" onClick={p.onRedo} disabled={!p.canRedo} title="Redo (⇧⌘Z)">
            <Redo2 size={16} />
          </button>
        </>
      ) : (
        <BarMenu
          title="Canvas note, undo, redo"
          items={[
            { label: 'Canvas note', icon: SquareStack, run: p.onAddCanvas },
            'sep',
            { label: 'Undo', icon: Undo2, kbd: '⌘Z', disabled: !p.canUndo, run: p.onUndo },
            { label: 'Redo', icon: Redo2, kbd: '⇧⌘Z', disabled: !p.canRedo, run: p.onRedo },
          ]}
        />
      )}
    </div>
  );
}
