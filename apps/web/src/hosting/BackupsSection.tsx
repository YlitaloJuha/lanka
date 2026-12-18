// Settings → Backups: nightly backups and snapshots between them (database, notes, files), the copy on another machine,
// run now, download, the last failure.

import { useCallback, useEffect, useState } from 'react';
import { Download, HardDriveDownload } from 'lucide-react';
import { SNAPSHOT_HOURS, type BackupStatus } from '@lanka/core';
import { api } from '../api.ts';
import { formatDateTime, relativeTime } from '../ui/dates.ts';
import { CopyButton } from '../ui/CopyButton.tsx';
import { Pill } from '../ui/Pill.tsx';
import { Card, Locked, type SectionProps } from './sections.tsx';
import { formatBytes } from '../ui/numbers.ts';

const KIND = { nightly: 'Nightly', snapshot: 'Snapshot', manual: 'By hand', update: 'Before update' } as const;
const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

export function BackupsSection(props: SectionProps) {
  const { settings } = props;
  const [status, setStatus] = useState<BackupStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [at, setAt] = useState(settings.backupHour);
  const [keep, setKeep] = useState(settings.backupKeep);
  const [every, setEvery] = useState(settings.snapshotHours);
  const load = useCallback(() => api.backups().then(setStatus, (e: Error) => setError(e.message)), []);
  useEffect(() => void load(), [load]);

  const now = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.backupNow();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const locked = (k: 'backupHour' | 'backupKeep' | 'snapshotHours') => settings.locked.includes(k);
  const shown = status?.backups.slice(0, 10) ?? [];
  const lastGood = status?.backups.find((b) => b.kind !== 'update');
  return (
    <Card
      {...props}
      title="Backup schedule"
      intro="Every night Lanka copies the database, the notes and the attached files, and takes snapshots between nights. Unchanged files are shared between backups, so each one adds little."
      patch={() => ({
        ...(locked('backupHour') ? {} : { backupHour: at }),
        ...(locked('backupKeep') ? {} : { backupKeep: keep }),
        ...(locked('snapshotHours') ? {} : { snapshotHours: every }),
      })}
    >
      {status?.failure && (
        <p className="form-error" role="alert">
          The last backup failed {relativeTime(status.failure.at)}: {status.failure.message}
          {lastGood ? ` The last good one is from ${relativeTime(lastGood.at)}.` : ''}
        </p>
      )}
      {status && (
        <div className="h-field">
          Folder
          <div className="h-row">
            <code className="h-path" title={status.dir}>
              {status.dir}
            </code>
            <CopyButton text={status.dir} />
          </div>
        </div>
      )}
      <div className="h-row bk-settings">
        <label className="h-field">
          <span>
            Time{status ? ` (${status.timeZone})` : ''} <Locked k="backupHour" settings={settings} />
          </span>
          <select value={at} onChange={(e) => setAt(Number(e.target.value))} disabled={locked('backupHour')}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {hour(h)}
              </option>
            ))}
          </select>
        </label>
        <label className="h-field">
          <span>
            Nights kept <Locked k="backupKeep" settings={settings} />
          </span>
          <input type="number" className="h-narrow" min={1} max={365} value={keep} onChange={(e) => setKeep(Number(e.target.value))} disabled={locked('backupKeep')} />
        </label>
        <label className="h-field" title="Snapshots are kept for two days">
          <span>
            Snapshots <Locked k="snapshotHours" settings={settings} />
          </span>
          <select value={every} onChange={(e) => setEvery(Number(e.target.value))} disabled={locked('snapshotHours')}>
            {SNAPSHOT_HOURS.map((h) => (
              <option key={h} value={h}>
                {h === 0 ? 'Off' : h === 1 ? 'Every hour' : `Every ${h} hours`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <CopyStatus status={status} />
      <div className="h-row">
        <button type="button" className="btn" onClick={() => void now()} disabled={busy}>
          <HardDriveDownload size={14} /> {busy ? 'Backing up…' : 'Back up now'}
        </button>
        {error && <span className="form-error" role="alert">{error}</span>}
      </div>
      {shown.length === 0 ? (
        <p className="h-hint">No backups yet. The first nightly one runs at {hour(settings.backupHour)}.</p>
      ) : (
        <ul className="bk-list">
          {shown.map((b) => (
            <li key={b.name}>
              <span className="bk-kind">{KIND[b.kind]}</span>
              <span className="bk-when" title={formatDateTime(b.at)}>
                {relativeTime(b.at)}
              </span>
              <span className="bk-size">{formatBytes(b.bytes)}</span>
              <a className="btn small" href={`/api/backups/${encodeURIComponent(b.name)}/download`} download>
                <Download size={13} /> Download
              </a>
            </li>
          ))}
        </ul>
      )}
      <p className="h-hint">Download one to keep it on another disk or computer. Backups hold your settings: keep them private.</p>
    </Card>
  );
}

/** The copy on another machine: where, the newest checked copy, a failure, or how to set it up. */
function CopyStatus({ status }: { status?: BackupStatus }) {
  if (!status) return null;
  const copy = status.copy;
  if (!copy) return null;
  return (
    <div className="h-field">
      Copy on another machine
      <div className="h-row">
        <code className="h-path" title={copy.dir}>
          {copy.dir}
        </code>
        <CopyButton text={copy.dir} />
      </div>
      {copy.failure ? (
        <p className="form-error" role="alert">
          The last copy failed {relativeTime(copy.failure.at)}: {copy.failure.message}
        </p>
      ) : (
        <p className="h-hint">{copy.copying ? 'Copying now…' : copy.last ? `Newest checked copy: ${relativeTime(copy.last.at)}.` : 'No copy yet: the next backup makes one.'}</p>
      )}
      {copy.sameDisk && (
        <p className="h-hint">
          <Pill tone="warn">Same disk</Pill> This folder is on the same disk as the backups, so it won't survive that disk. Mount one from another machine.
        </p>
      )}
    </div>
  );
}
