// A fake GitLab v4 API for the Git host specs (e2e/server.ts): one project, acme/widget, read with a token that starts
// with glpat-. It answers a merge request, a commit, a branch and an empty pipeline list, and refuses any other token.

import { createServer, type Server } from 'node:http';

const PROJECT = '/api/v4/projects/acme%2Fwidget';

export async function startFakeGitLab(port = 0): Promise<{ url: string; server: Server }> {
  const web = `http://127.0.0.1:${port}/acme/widget`;
  const sha = 'a'.repeat(40);
  const answers: Record<string, unknown> = {
    '': { path_with_namespace: 'acme/widget', default_branch: 'main', visibility: 'private', web_url: web },
    '/pipelines': [],
    '/merge_requests': [
      { iid: 4, title: 'Add the gizmo', state: 'opened', draft: false, author: { username: 'ann' }, source_branch: 'gizmo', target_branch: 'main', sha, updated_at: '2026-12-01T09:00:00.000Z', web_url: `${web}/-/merge_requests/4`, description: '' },
    ],
    '/issues': [],
    '/repository/commits': [{ id: sha, message: 'Ship it', author_name: 'Ann', author_email: 'ann@example.test', authored_date: '2026-12-01T09:59:00.000Z', web_url: `${web}/-/commit/${sha}` }],
    '/events': [],
    '/releases': [],
    '/repository/tags': [],
    '/repository/branches': [{ name: 'main', protected: true, commit: { id: sha } }],
  };
  const server = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (!String(req.headers['private-token'] ?? '').startsWith('glpat-')) return send(401, { message: '401 Unauthorized' });
    if (!u.pathname.startsWith(PROJECT)) return send(404, { message: '404 Project Not Found' });
    const rest = u.pathname.slice(PROJECT.length);
    if (rest.endsWith('/statuses')) return send(200, []);
    if (rest in answers) return send(200, answers[rest]);
    send(404, { message: '404 Not Found' });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${port}`, server };
}
