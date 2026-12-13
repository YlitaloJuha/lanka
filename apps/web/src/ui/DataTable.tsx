// A table for admin pages: sortable headers (with an optional ⓘ note), an optional checkbox column, a "…" menu per
// row, mono cells for numbers and ids, and an empty state.

import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Ellipsis, Info } from 'lucide-react';
import { MenuItems, type MenuItem } from './PageHeader.tsx';
import { usePopover } from './usePopover.ts';
import './admin.css';
import { useArrivals } from '../motion.ts';

export interface Column<T> {
  id: string;
  label: string;
  /** Explains the column, under ⓘ in its header. */
  info?: string;
  /** Makes the column sortable. */
  sort?(a: T, b: T): number;
  mono?: boolean;
  align?: 'start' | 'end';
  render(row: T): ReactNode;
}

export type SortState = { by: string; dir: 'asc' | 'desc' };

interface Props<T> {
  /** Names the table for screen readers. */
  label: string;
  rows: T[];
  columns: Column<T>[];
  rowKey(row: T): string;
  sort?: SortState;
  /** A checkbox per row, and one for all in the header. */
  selection?: { selected: Set<string>; onChange(next: Set<string>): void; rowLabel(row: T): string };
  /** The row's "…" menu; no items, no menu. */
  menu?(row: T): MenuItem[];
  menuLabel?(row: T): string;
  empty: ReactNode;
  /** The row a side pane shows, highlighted. */
  active?: string;
}

export function DataTable<T>({ label, rows, columns, rowKey, sort: initial, selection, menu, menuLabel, empty, active }: Props<T>) {
  const [sort, setSort] = useState<SortState | undefined>(initial);
  const sorted = useMemo(() => {
    const col = sort && columns.find((c) => c.id === sort.by);
    if (!sort || !col?.sort) return rows;
    const out = [...rows].sort(col.sort);
    return sort.dir === 'desc' ? out.reverse() : out;
  }, [rows, columns, sort]);
  const keys = sorted.map(rowKey);
  const arrivals = useArrivals<HTMLDivElement>(keys);
  const allOn = !!selection && keys.length > 0 && keys.every((k) => selection.selected.has(k));

  const flip = (c: Column<T>) => setSort((s) => (s?.by === c.id ? { by: c.id, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { by: c.id, dir: 'asc' }));
  const pick = (key: string, on: boolean) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (on) next.add(key);
    else next.delete(key);
    selection.onChange(next);
  };

  return (
    <div className="dt-wrap" ref={arrivals}>
      <table className={`dt ${selection ? 'has-check' : ''}`} aria-label={label}>
        <thead>
          <tr>
            {selection && (
              <th className="dt-check">
                <input type="checkbox" checked={allOn} aria-label="Select all" onChange={(e) => selection.onChange(e.target.checked ? new Set(keys) : new Set())} />
              </th>
            )}
            {columns.map((c) => {
              const on = sort?.by === c.id;
              return (
                <th key={c.id} className={c.align === 'end' ? 'is-end' : ''} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  <span className="dt-th">
                    {c.sort ? (
                      <button className="dt-sort" onClick={() => flip(c)}>
                        {c.label}
                        {on ? sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : <ArrowDown size={12} className="dt-sort-idle" />}
                      </button>
                    ) : (
                      c.label
                    )}
                    {c.info && (
                      <span className="dt-info" title={c.info} aria-label={c.info} role="img">
                        <Info size={12} />
                      </span>
                    )}
                  </span>
                </th>
              );
            })}
            {menu && <th className="dt-menu-col" aria-label="Actions" />}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => {
            const key = rowKey(row);
            const items = menu?.(row) ?? [];
            return (
              <tr key={key} data-arrive={key} className={selection?.selected.has(key) || key === active ? 'is-selected' : ''}>
                {selection && (
                  <td className="dt-check">
                    <input type="checkbox" checked={selection.selected.has(key)} aria-label={`Select ${selection.rowLabel(row)}`} onChange={(e) => pick(key, e.target.checked)} />
                  </td>
                )}
                {columns.map((c) => (
                  <td key={c.id} className={`${c.mono ? 'is-mono' : ''} ${c.align === 'end' ? 'is-end' : ''}`}>
                    {c.render(row)}
                  </td>
                ))}
                {menu && <td className="dt-menu-col">{items.length > 0 && <RowMenu items={items} label={menuLabel?.(row) ?? 'Actions'} />}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <div className="dt-empty">{empty}</div>}
    </div>
  );
}

function RowMenu({ items, label }: { items: MenuItem[]; label: string }) {
  const [open, setOpen] = useState(false);
  const box = usePopover(open, setOpen);
  return (
    <div className="popover-wrap" ref={box}>
      <button className="icon" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Ellipsis size={16} />
      </button>
      {open && (
        <div className="popover admin-menu dt-row-menu" role="menu">
          <MenuItems items={items} onPicked={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
