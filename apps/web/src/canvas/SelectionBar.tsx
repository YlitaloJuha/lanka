// The bar under a selection: align, distribute, group, state, ask, delete; Edit and Rename for one note. When the
// canvas is narrow the tools fold into "⋯": layout first, then Edit, Rename and Ask, then Delete.

import { useRef } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  Bot,
  Pencil,
  SquareDashed,
  TextCursorInput,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { AlignAxis } from '@lanka/core';
import { BarMenu, useFold, type BarItem } from './barFold.tsx';
import { TrackSelection } from '../tasks/StateMenu.tsx';

interface Props {
  count: number;
  movable: number;
  onAlign(axis: AlignAxis): void;
  onDistribute(horizontal: boolean): void;
  onGroup(): void;
  onAsk(): void;
  onDelete(): void;
  onClear(): void;
  /** One note selected: edit its text, rename it. */
  onEdit?(): void;
  onRename?(): void;
  /** Notes and files in the selection: their state, owner and dates. */
  trackIds?: string[];
}

const ALIGN: [AlignAxis, string, LucideIcon][] = [
  ['left', 'Align left', AlignStartVertical],
  ['centerX', 'Align centre (x)', AlignCenterVertical],
  ['right', 'Align right', AlignEndVertical],
  ['top', 'Align top', AlignStartHorizontal],
  ['centerY', 'Align centre (y)', AlignCenterHorizontal],
  ['bottom', 'Align bottom', AlignEndHorizontal],
];

export function SelectionBar(p: Props) {
  const bar = useRef<HTMLDivElement>(null);
  // Clear of the zoom buttons at the canvas's bottom left
  const fold = useFold(bar, 3, { left: 58, centred: true });
  const more: BarItem[] = [];
  if (fold >= 2 && p.onEdit) more.push({ label: 'Edit', icon: Pencil, kbd: 'Enter', run: p.onEdit }, { label: 'Rename', icon: TextCursorInput, kbd: 'F2', run: () => p.onRename?.() }, 'sep');
  if (fold >= 1) {
    more.push({ group: 'Align' }, ...ALIGN.map(([axis, label, icon]): BarItem => ({ label, icon, disabled: p.movable < 2, run: () => p.onAlign(axis) })), 'sep');
    more.push(
      { label: 'Distribute horizontally', icon: AlignHorizontalDistributeCenter, disabled: p.movable < 3, run: () => p.onDistribute(true) },
      { label: 'Distribute vertically', icon: AlignVerticalDistributeCenter, disabled: p.movable < 3, run: () => p.onDistribute(false) },
      'sep',
      { label: 'Group selected', icon: SquareDashed, disabled: p.count < 2, run: p.onGroup },
    );
  }
  if (fold >= 2) more.push('sep', { label: 'Ask the assistant', icon: Bot, run: p.onAsk });
  if (fold >= 3) more.push({ label: `Delete ${p.count === 1 ? 'selected' : `${p.count} selected`}`, icon: Trash2, danger: true, run: p.onDelete });
  return (
    <div className="lk-selbar" role="toolbar" aria-label="Selection" ref={bar}>
      {fold < 3 && <span className="lk-count">{p.count}</span>}
      {p.onEdit && fold < 2 && (
        <>
          <span className="lk-sep" />
          <button className="lk-tool icon-only" title="Edit (Enter)" aria-label="Edit" onClick={p.onEdit}>
            <Pencil size={16} />
          </button>
          <button className="lk-tool icon-only" title="Rename (F2)" aria-label="Rename" onClick={p.onRename}>
            <TextCursorInput size={16} />
          </button>
        </>
      )}
      {fold < 1 && (
        <>
          <span className="lk-sep" />
          {ALIGN.map(([axis, label, Icon], i) => (
            <span key={axis} style={{ display: 'contents' }}>
              {i === 3 && <span className="lk-sep" />}
              <button className="lk-tool icon-only" title={label} disabled={p.movable < 2} onClick={() => p.onAlign(axis)}>
                <Icon size={16} />
              </button>
            </span>
          ))}
          <span className="lk-sep" />
          <button className="lk-tool icon-only" title="Distribute horizontally" disabled={p.movable < 3} onClick={() => p.onDistribute(true)}>
            <AlignHorizontalDistributeCenter size={16} />
          </button>
          <button className="lk-tool icon-only" title="Distribute vertically" disabled={p.movable < 3} onClick={() => p.onDistribute(false)}>
            <AlignVerticalDistributeCenter size={16} />
          </button>
        </>
      )}
      {fold < 3 && <span className="lk-sep" />}
      {fold < 1 && (
        <button className="lk-tool icon-only" title="Group selected" disabled={p.count < 2} onClick={p.onGroup}>
          <SquareDashed size={16} />
        </button>
      )}
      {!!p.trackIds?.length && <TrackSelection ids={p.trackIds} />}
      {fold < 2 && (
        <button className="lk-tool icon-only" title="Ask the assistant about the selection" onClick={p.onAsk}>
          <Bot size={16} />
        </button>
      )}
      {fold < 3 && (
        <button data-intent="delete" className="lk-tool icon-only danger" title="Delete selected" onClick={p.onDelete}>
          <Trash2 size={16} />
        </button>
      )}
      {fold >= 1 && <BarMenu items={more} title={fold >= 2 ? 'More tools' : 'Align, distribute, group'} up />}
      <span className="lk-sep" />
      <button className="lk-tool icon-only" title="Clear selection (Esc)" onClick={p.onClear}>
        <X size={16} />
      </button>
    </div>
  );
}
