// The host checks GitHub only on request. Operators apply updates themselves.
import { useState } from 'react';
import { call } from './api.ts';
import { Block, fatal, useAdmin } from './ui.tsx';

type Report = { status: 'current'; current: string } | { status: 'empty'; current: string } | { status: 'available'; current: string; latest: string };

export function Updates() {
  const { fail } = useAdmin();
  const [result, setResult] = useState<Report | { status: 'error'; message: string } | 'checking'>();
  const check = async () => {
    setResult('checking');
    try {
      setResult(await call<Report>('host.checkUpdate'));
    } catch (e) {
      if (fatal(e)) fail(e);
      else setResult({ status: 'error', message: e instanceof Error ? e.message : 'Could not check GitHub for updates.' });
    }
  };

  const button = (
    <button className="btn" disabled={result === 'checking'} onClick={() => void check()}>
      Check for updates
    </button>
  );
  return (
    <Block title="Host updates" actions={button}>
      <div className="update-result" role="status">
        {!result ? (
          <span className="muted">Check GitHub Releases for a newer version of Lanka. Updates are installed manually.</span>
        ) : result === 'checking' ? (
          'Checking GitHub Releases…'
        ) : result.status === 'error' ? (
          <span className="danger-text">{result.message}</span>
        ) : result.status === 'empty' ? (
          <>No published release found on GitHub. This host runs Lanka {result.current}.</>
        ) : result.status === 'current' ? (
          <>Lanka {result.current} is up to date.</>
        ) : (
          <>
            <strong>Lanka {result.latest} is available.</strong> This host runs {result.current}.{' '}
            <a href="https://github.com/YlitaloJuha/lanka/releases/latest" rel="noopener noreferrer" target="_blank">View release on GitHub</a>
            <ol>
              <li>Back up now under Backups and copy the snapshot off the server. Keep your current project name and directory. Include your usual Compose files on every command, including the SMTP file if enabled.</li>
              <li>For an image deployment, set <code>LANKA_HOST_IMAGE</code> in <code>.env</code> to the release image tag or digest. Run <code>docker compose pull lanka</code> then <code>docker compose up -d --wait</code>.</li>
              <li>For a source deployment, check out the release or update the Compose file and its pinned <code>LANKA_BUILD_CONTEXT</code>. Run <code>docker compose up -d --build --wait</code>.</li>
            </ol>
          </>
        )}
      </div>
    </Block>
  );
}
