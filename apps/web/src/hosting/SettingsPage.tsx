// Settings, as pages (`/settings/<page>`): a list on the left, the page on the right with its header.

import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { EngineSettings, SettingsPatch } from '@lanka/core';
import { api } from '../api.ts';
import { navigate, replacePath } from '../router.ts';
import { ShellPortal } from '../shell/context.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { settingsPage, SETTINGS_PAGES } from './pages.tsx';
import './hosting.css';
import { Loading } from '../ui/Throbber.tsx';

export function SettingsPage({ page: pageId }: { page?: string }) {
  const [settings, setSettings] = useState<EngineSettings>();
  const [error, setError] = useState<string>();
  const page = settingsPage(pageId);
  const title = page ? page.title : 'Not found';

  useEffect(() => {
    api.settings().then(setSettings, (e: Error) => setError(e.message));
  }, []);
  // Old addresses (`/hosting/…`, a page that moved) land on their page here
  useEffect(() => {
    if (page && (location.pathname.startsWith('/hosting') || (pageId && pageId !== page.id))) replacePath(`/settings/${page.id}`);
  }, [page, pageId]);

  const save = async (patch: SettingsPatch) => setSettings(await api.saveSettings(patch));

  const crumbs: { label: string; href?: string }[] = [];
  return (
    <main className="hosting" tabIndex={-1}>
      <ShellPortal slot="page">
        <a className="crumb" href="/settings" onClick={(e) => (e.preventDefault(), navigate('/settings'))}>
          Settings
        </a>
        <ChevronRight size={14} className="crumb-sep" aria-hidden />
        <span className="crumb" aria-current="page">
          {title}
        </span>
      </ShellPortal>
      <nav className="hp-nav" aria-label="Settings pages">
        {[...new Set(SETTINGS_PAGES.map((p) => p.group))].map((g) => (
          <div key={g} className="hp-group">
            <h2>{g}</h2>
            {SETTINGS_PAGES.filter((p) => p.group === g).map((p) => {
              const Icon = p.icon;
              const href = `/settings/${p.id}`;
              return (
                <a
                  key={p.id}
                  href={href}
                  className={p.id === page?.id ? 'is-on' : ''}
                  aria-current={p.id === page?.id ? 'page' : undefined}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                    e.preventDefault();
                    navigate(href);
                  }}
                >
                  <Icon size={15} /> {p.title}
                </a>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="hp-main">
        <div className={`hosting-inner ${page?.ownHeader ? 'is-wide' : ''}`}>
          {!page ? (
            <PageHeader crumbs={[{ label: 'Settings', href: '/settings' }]} title="Not found" subtitle="There is no such Settings page." />
          ) : !settings ? (
            <>
              <PageHeader crumbs={crumbs} title={title} />
              <p className="muted">{error ?? <Loading />}</p>
            </>
          ) : (
            <>
              {!page.ownHeader && <PageHeader crumbs={crumbs} title={title} subtitle={page.intro} />}
              {page.render({ settings, save, crumbs })}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
