// "About Lanka": the app, its engine's build and where it runs (like macOS "About This Mac").

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { APP_NAME, type AboutInfo } from '@lanka/core';
import { api } from '../api.ts';
import { APP_DOWNLOAD, isApp, restartToUpdate, useAppUpdate } from '../desktop.ts';
import { Logo, Wordmark } from '../ui/Logo.tsx';
import { Modal } from '../ui/Modal.tsx';
import { formatDate, formatTime, isToday } from '../ui/dates.ts';
import { Loading } from '../ui/Throbber.tsx';

const day = (iso: string) => formatDate(iso, true);
const since = (iso: string) => `${isToday(iso) ? 'today' : day(iso)}, ${formatTime(iso)}`;

export function AboutDialog({ onSettings, onClose }: { onSettings(): void; onClose(): void }) {
  const [about, setAbout] = useState<AboutInfo>();
  const [error, setError] = useState<string>();
  const update = useAppUpdate();

  useEffect(() => {
    api.about().then(setAbout, (e: Error) => setError(e.message));
  }, []);

  const rows: [string, string][] = about
    ? [
        ['Version', about.version],
        ['Build', about.running.label],
        ...(about.running.date ? ([['Built', day(about.running.date)]] as [string, string][]) : []),
        ['Engine', `${about.engine === 'rust' ? 'Rust' : `Node ${about.node.replace(/^v/, '')}`} · ${about.os}`],
        ['Running since', since(about.startedAt)],
      ]
    : [];

  return (
    <Modal title={`About ${APP_NAME}`} head={false} className="about" onClose={onClose}>
      <button className="icon about-close" onClick={onClose} title="Close">
        <X size={15} />
      </button>
      <Logo size={84} />
      <h2>
        <Wordmark height={30} title={APP_NAME} />
      </h2>
      <p className="about-tag">Plan, spec and track engineering projects on one live canvas</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!about && !error && <p className="muted"><Loading /></p>}
      {about && (
        <dl className="about-facts">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {update.phase === 'ready' ? (
        <p className="about-update">
          Lanka {update.version} is ready.{' '}
          <button className="btn small" onClick={restartToUpdate}>
            Restart to update
          </button>
        </p>
      ) : update.phase === 'available' ? (
        <p className="about-update">
          <a href={update.url} target="_blank" rel="noreferrer">
            Download Lanka {update.version}
          </a>
        </p>
      ) : update.phase === 'downloading' ? (
        <p className="about-update muted">Downloading Lanka {update.version}…</p>
      ) : (
        isApp() && (
          <p className="about-update muted">
            Newer versions:{' '}
            <a href={APP_DOWNLOAD} target="_blank" rel="noreferrer">
              the download page
            </a>
          </p>
        )
      )}
      <button
        className="btn"
        onClick={() => {
          onClose();
          onSettings();
        }}
      >
        Settings…
      </button>
      <p className="about-legal">
        Copyright 2026 Juha Ylitalo. Open source under the{' '}
        <a href="https://opensource.org/license/mit" target="_blank" rel="noreferrer">
          MIT License
        </a>
        , provided as is, without warranty. Built with open-source software:{' '}
        <a href="/third-party-notices.txt" target="_blank" rel="noreferrer">
          third-party notices
        </a>
        .
      </p>
    </Modal>
  );
}
