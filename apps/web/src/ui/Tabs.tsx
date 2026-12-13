// Segmented tabs with counts, for switching views within an admin page.

import './admin.css';

export interface TabItem<T extends string> {
  id: T;
  label: string;
  count?: number;
}

/** Segmented tabs, each with an optional count ("Everyone 24"). */
export function Tabs<T extends string>({ items, value, onChange, label }: { items: TabItem<T>[]; value: T; onChange(id: T): void; label: string }) {
  return (
    <div className="seg-tabs" role="tablist" aria-label={label}>
      {items.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} className={t.id === value ? 'is-on' : ''} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count !== undefined && <span className="seg-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

