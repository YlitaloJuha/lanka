// These routes share one dialog. Changing sections keeps the workspace and search navigation mounted.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';
import type { EngineSettings, SettingsPatch } from '@lanka/core';
import { api } from '../api.ts';
import { closeSettings, navigate, replacePath } from '../router.ts';
import { useModalDialog } from '../ui/Modal.tsx';
import { Loading } from '../ui/Throbber.tsx';
import { settingsPage, SETTINGS_PAGES } from './pages.tsx';
import { UsageSection } from './UsageSection.tsx';
import './hosting.css';

export function SettingsPage({ page: pageId }: { page?: string }) {
  const dialog = useModalDialog(closeSettings);
  const usage = pageId === 'usage';
  const keys = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key === 'Escape' && (e.repeat || e.nativeEvent.isComposing)) e.preventDefault();
    if (usage || e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable], dialog:not(.settings-window)')) return;
    e.preventDefault();
    dialog.ref.current?.querySelector<HTMLInputElement>('.hp-search input')?.focus();
  };
  return (
    <dialog {...dialog} className="modal settings-window" aria-label={usage ? 'Usage' : 'Settings'} onKeyDown={keys}>
      <div className="settings-surface" tabIndex={-1} data-autofocus>
        {usage ? <UsageSection onClose={closeSettings} /> : <SettingsContent pageId={pageId} />}
      </div>
    </dialog>
  );
}

function SettingsContent({ pageId }: { pageId?: string }) {
  const [settings, setSettings] = useState<EngineSettings>();
  const [error, setError] = useState<string>();
  const page = settingsPage(pageId);
  useEffect(() => {
    api.settings().then(setSettings, (e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    if (page && (location.pathname.startsWith('/hosting') || (pageId && pageId !== page.id))) replacePath(`/settings/${page.id}`);
  }, [page, pageId]);

  const save = async (patch: SettingsPatch) => setSettings(await api.saveSettings(patch));
  return (
    <div className="hosting">
      <SettingsNav current={page?.id} />
      <header className="hp-title">
        <a href="/settings" onClick={(e) => { e.preventDefault(); navigate('/settings'); }}>Settings</a>
        <span aria-hidden>/</span>
        <h1>{page?.title ?? 'Not found'}</h1>
        <button type="button" className="icon" aria-label="Close" title="Close (Esc)" onClick={closeSettings}><X size={17} /></button>
      </header>
      <div className="hp-main" key={page?.id}>
        <div className={`hosting-inner ${page?.wide ? 'is-wide' : ''}`}>
          {page?.intro && <p className="hp-intro">{page.intro}</p>}
          {!page ? <p>There is no such Settings page.</p> : !settings ? (
            <p className="muted">{error ?? <Loading />}</p>
          ) : page.render({ settings, save, crumbs: [], onClose: closeSettings })}
        </div>
      </div>
    </div>
  );
}

function SettingsNav({ current }: { current?: string }) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const words = query.toLowerCase().trim().split(/\s+/);
  const pages = SETTINGS_PAGES.filter((p) => {
    const terms = `${p.group} ${p.title} ${p.keywords}`.toLowerCase();
    return words.every((word) => terms.includes(word));
  });
  const clear = () => {
    setQuery('');
    search.current?.focus();
  };
  const keyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return;
    if (e.key === 'Escape' && query) {
      e.preventDefault();
      e.stopPropagation();
      clear();
      return;
    }
    const links = Array.from(e.currentTarget.querySelectorAll('a'));
    const at = links.indexOf(e.target as HTMLAnchorElement);
    if (e.target === search.current && e.key === 'Enter' && query.trim()) {
      e.preventDefault();
      links[0]?.click();
      return;
    }
    if (!links.length || (at < 0 && e.target !== search.current)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || (at >= 0 && ['Home', 'End'].includes(e.key))) {
      e.preventDefault();
      const last = links.length - 1;
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? last : e.key === 'ArrowUp' ? (at < 0 ? last : at - 1) : at + 1;
      (links[next] ?? search.current)?.focus();
    }
  };
  return (
    <nav className="hp-nav" aria-label="Settings pages" onKeyDown={keyDown}>
      <div className="hp-search">
        <Search size={15} aria-hidden />
        <input ref={search} type="search" className="bare" aria-label="Search settings" placeholder="Search" aria-keyshortcuts="/" value={query} onChange={(e) => setQuery(e.target.value)} />
        {!query && <kbd aria-hidden>/</kbd>}
        {query && <button className="icon small" type="button" aria-label="Clear settings search" onClick={clear}><X size={14} /></button>}
      </div>
      {!pages.length && <span role="status" className="muted small">No matching settings</span>}
      {[...new Set(pages.map((p) => p.group))].map((group) => (
        <div key={group} className="hp-group">
          {group && <h2>{group}</h2>}
          {pages.filter((p) => p.group === group).map(({ id, title, icon: Icon }) => {
            const href = `/settings/${id}`;
            return (
              <a
                key={id}
                href={href}
                aria-current={id === current ? 'page' : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                  e.preventDefault();
                  setQuery('');
                  navigate(href);
                }}
              >
                <Icon size={16} aria-hidden /> {title}
              </a>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
