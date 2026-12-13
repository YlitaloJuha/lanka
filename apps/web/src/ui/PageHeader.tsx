// Dashboard pages (Settings, project Stats, Git): the page header with breadcrumbs,
// the title and one primary action, a split button for its siblings, and the menu rows they share.

import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, CircleHelp } from 'lucide-react';
import { navigate } from '../router.ts';
import { usePopover } from './usePopover.ts';
import './admin.css';

export interface Crumb {
  label: string;
  href?: string;
}

/** Breadcrumbs, the H1, one primary action (a button or a `SplitButton`), then anything below (tabs, a note).
 *  `level` 2 for a page inside a page that has its own H1 (a project view). `help`: what the page is, behind a (?)
 *  beside the title, for pages whose name says enough. */
export function PageHeader({ crumbs, title, subtitle, help, action, level = 1, children }: { crumbs?: Crumb[]; title: string; subtitle?: ReactNode; help?: ReactNode; action?: ReactNode; level?: 1 | 2; children?: ReactNode }) {
  const Heading = level === 1 ? 'h1' : 'h2';
  const [helpOpen, setHelpOpen] = useState(false);
  return (
    <header className="page-head">
      {crumbs && crumbs.length > 0 && (
        <nav className="page-crumbs" aria-label="Page breadcrumbs">
          {crumbs.map((c, i) => (
            <span key={i} className="page-crumb">
              {i > 0 && <ChevronRight size={12} aria-hidden />}
              {c.href ? (
                <a
                  href={c.href}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                    e.preventDefault();
                    navigate(c.href!);
                  }}
                >
                  {c.label}
                </a>
              ) : (
                <span aria-current="page">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      <div className="page-title-row">
        <Heading>
          {title}
          {help && (
            <button type="button" className="icon small page-help" aria-expanded={helpOpen} aria-label={`About ${title}`} title={`About ${title}`} onClick={() => setHelpOpen((o) => !o)}>
              <CircleHelp size={14} />
            </button>
          )}
        </Heading>
        {action && <div className="page-action">{action}</div>}
      </div>
      {subtitle && <p className="page-sub">{subtitle}</p>}
      {help && helpOpen && <p className="page-sub">{help}</p>}
      {children}
    </header>
  );
}

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onClick(): void;
}

/** The primary action, and ▾ for its siblings. */
export function SplitButton({ label, icon, onClick, items, menuLabel }: { label: string; icon?: ReactNode; onClick(): void; items: MenuItem[]; menuLabel: string }) {
  const [open, setOpen] = useState(false);
  const box = usePopover(open, setOpen);
  return (
    <div className="split-btn popover-wrap" ref={box}>
      <button className="btn primary" onClick={onClick}>
        {icon} {label}
      </button>
      <button className="btn primary" aria-label={menuLabel} title={menuLabel} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="popover admin-menu" role="menu">
          <MenuItems items={items} onPicked={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

export function MenuItems({ items, onPicked }: { items: MenuItem[]; onPicked(): void }) {
  return (
    <>
      {items.map((it) => (
        <button
          key={it.label}
          className={`menu-item ${it.danger ? 'danger' : ''}`}
          role="menuitem"
          disabled={it.disabled}
          onClick={() => {
            onPicked();
            it.onClick();
          }}
        >
          {it.icon} {it.label}
        </button>
      ))}
    </>
  );
}

