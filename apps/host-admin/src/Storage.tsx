import { Archive, ArrowUpRight, HardDrive } from 'lucide-react';
import type { BackupStatus, Health, LastBackup } from './api.ts';
import { bytes, href, plural, when } from './ui.tsx';

const date = (at?: string) => at && Number.isFinite(Date.parse(at)) ? when(at) : 'time unavailable';

function Disk({ disk }: { disk: Health['disk'] }) {
  if (!disk || !Number.isFinite(disk.total) || !(disk.total > 0 && disk.free >= 0 && disk.free <= disk.total) || disk.level === 'unknown') return <span>Disk space unavailable</span>;
  const used = disk.total - disk.free;
  return (
    <>
      <span>{Math.round(100 * used / disk.total)}% used · {bytes(disk.free)} free of {bytes(disk.total)}</span>
      <meter data-level={disk.level} aria-label="Disk used" min={0} max={disk.total} value={used} />
      {disk.level === 'critical' && <strong className="danger-text">Critically low disk space. Under 1 GB remains. Free space or expand the data volume now.</strong>}
      {disk.level === 'low' && <span className="warn-note">Low disk space. Check the data volume and make room for writes and backups.</span>}
    </>
  );
}

export function BackupSummary({ backup, last, running }: { backup?: BackupStatus; last?: LastBackup | null; running: boolean }) {
  const latest = backup?.latest;
  const at = backup ? latest?.at : last?.ok ? last.at : undefined;
  const empty = backup ? backup.count === 0 : last === null;
  return (
    <div className="backup-summary">
      {last && !last.ok && <strong className="danger-text">Backup failed {date(last.at)}. {last.error} Check free space and folder permissions, then try again.</strong>}
      {at ? <span>Latest snapshot · {date(at)}</span> : empty ? <span>No backups found. Choose Back up now in Backups.</span> : !last && <span>Backup status unavailable</span>}
      {latest?.stale && <span className="warn-note">The newest snapshot is over 36 hours old. Run a backup and check the schedule.</span>}
      {latest?.missingFiles ? (
        <span className="danger-text">{plural(latest.missingFiles, 'file')} missing from the snapshot. Keep older copies and check the file store.</span>
      ) : last?.warning && <span className="warn-note">{last.warning}</span>}
      {backup && (
        <>
          {Number.isFinite(backup.count) && Number.isFinite(backup.keep) && <span>{backup.count} saved · Keeping {backup.keep}</span>}
          {running && backup.nextAt !== undefined && (backup.nextAt ? <span>Next backup · {date(backup.nextAt)}</span> : <span className="warn-note">Nightly backups are off. Set LANKA_HOST_BACKUP_HOUR to an hour from 0 to 23 and restart.</span>)}
        </>
      )}
    </div>
  );
}

export function Storage({ health, overview }: { health: Health; overview?: boolean }) {
  const Card = overview ? 'a' : 'div';
  return (
    <div className="host-storage">
      <Card href={overview ? href('health') : undefined}>
        <h2><HardDrive size={16} /> Server disk {overview && <ArrowUpRight size={14} />}</h2>
        <Disk disk={health.disk} />
      </Card>
      <a href={href('backups')}>
        <h2><Archive size={16} /> Last backup <ArrowUpRight size={14} /></h2>
        <BackupSummary last={health.lastBackup} backup={health.backup} running={health.running} />
      </a>
    </div>
  );
}
