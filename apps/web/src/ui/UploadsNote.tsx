// "Uploading report.pdf · 45 %" while files go up (any upload through api.ts).

import { useUploads } from '../uploads.ts';
import { ProgressBar } from './Throbber.tsx';

export function UploadsNote() {
  const uploads = useUploads();
  if (!uploads.length) return null;
  return (
    <div className="uploads-note" role="status">
      {uploads.map((u) => {
        const pct = u.total ? Math.round((u.loaded / u.total) * 100) : undefined;
        return (
          <div key={u.id} className="uploads-row">
            <span className="uploads-name">Uploading {u.name}</span>
            <ProgressBar {...(u.total ? { value: u.loaded / u.total } : {})} label={`Uploading ${u.name}`} />
            <span className="uploads-pct">{pct === undefined ? '…' : `${pct} %`}</span>
          </div>
        );
      })}
    </div>
  );
}
