// "About Lanka": the app, its engine's build and where it runs (like macOS "About This Mac").

import { useEffect, useRef, useState } from 'react';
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

const repo = 'https://github.com/YlitaloJuha/lanka';
type ReleaseCheck = Awaited<ReturnType<typeof api.checkUpdates>> | 'checking' | 'error';

export function showAbout(check = false) {
  window.dispatchEvent(new CustomEvent('lanka-about', { detail: check }));
}

/** Both native and Profile menu commands open this dialog without replacing an editor underneath it. */
export function AboutHost({ onSettings }: { onSettings?: () => void }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ReleaseCheck>();
  const pending = useRef(false);
  const check = () => {
    if (pending.current) return;
    pending.current = true;
    setResult('checking');
    void api.checkUpdates().then(setResult, () => setResult('error')).finally(() => { pending.current = false; });
  };
  useEffect(() => {
    const show = (event: Event) => {
      event.preventDefault();
      setOpen(true);
      if ((event as CustomEvent).detail === true && isApp()) check();
    };
    window.addEventListener('lanka-about', show);
    return () => window.removeEventListener('lanka-about', show);
  }, []);
  return open ? <AboutDialog onSettings={onSettings} onClose={() => setOpen(false)} check={check} result={result} /> : null;
}

function AboutDialog({ onSettings, onClose, check, result }: {
  onSettings?: () => void;
  onClose(): void;
  check(): void;
  result?: ReleaseCheck;
}) {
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
          <button className="btn small" onClick={restartToUpdate}>Restart to update</button>
        </p>
      ) : update.phase === 'downloading' ? (
        <p className="about-update muted">Downloading Lanka {update.version}…</p>
      ) : isApp() && (
        <div className="about-update">
          <button type="button" className="btn" disabled={result === 'checking'} onClick={check}>Check for updates</button>
          <div className="muted" role="status">
            {result === 'checking' ? 'Checking GitHub Releases…' : result === 'error' ? (
              <>Couldn’t check for updates. <a href={APP_DOWNLOAD} target="_blank" rel="noreferrer">Open GitHub Releases</a></>
            ) : result?.status === 'available' ? (
              <a href={APP_DOWNLOAD} target="_blank" rel="noreferrer">View Lanka {result.latest} on GitHub</a>
            ) : result?.status === 'current' ? (
              <>Lanka {result.current} is up to date.</>
            ) : result?.status === 'empty' ? 'No public release found on GitHub.' : update.phase === 'available' ? (
              <a href={update.url} target="_blank" rel="noreferrer">Download Lanka {update.version}</a>
            ) : (
              <>View releases on <a href={APP_DOWNLOAD} target="_blank" rel="noreferrer">the download page</a>.</>
            )}
          </div>
        </div>
      )}
      {onSettings && <button className="btn" onClick={() => { onClose(); onSettings(); }}>Settings…</button>}
      <footer className="about-legal">
        <p>© 2026 Juha Ylitalo</p>
        <div>
          <a href={repo} target="_blank" rel="noreferrer">GitHub</a>
          <a href={repo + '/blob/main/LICENSE'} target="_blank" rel="noreferrer">MIT License</a>
          <a href={repo + '/blob/main/docs/THIRD_PARTY_NOTICES.md'} target="_blank" rel="noreferrer">Third-party notices</a>
        </div>
        <p>Provided as is, without warranty. <a href="/third-party-notices.txt" target="_blank" rel="noreferrer">Bundled web notices</a></p>
      </footer>
    </Modal>
  );
}
