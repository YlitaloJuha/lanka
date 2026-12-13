import { describe, expect, it } from 'vitest';
import { GIT_KIND_LABELS, GIT_WORDS, gitWords, GITHUB_HOST, hostOf, routeOf, wordsOf } from './git-hosts.ts';

describe('git hosts', () => {
  it('names things in each host’s words', () => {
    expect(GIT_WORDS.github).toMatchObject({ host: 'GitHub', request: 'pull request', requestMark: '#', ci: 'Actions' });
    expect(GIT_WORDS.gitlab).toMatchObject({ request: 'merge request', requestShort: 'MR', requestMark: '!', ci: 'Pipelines' });
    expect(GIT_WORDS.git.releases).toBe('Tags');
    expect(gitWords({ kind: 'forgejo', name: 'Team Forgejo' }).host).toBe('Team Forgejo');
    // Boards from before hosts are github.com
    expect(hostOf({ repo: 'ann/demo' })).toEqual({ kind: 'github', webBase: 'https://github.com', path: 'ann/demo', name: 'GitHub' });
    expect(wordsOf({})).toEqual(GIT_WORDS.github);
    expect(wordsOf({ host: { kind: 'gitlab', name: 'Lab', webBase: 'https://lab.lan' } }).host).toBe('Lab');
    expect(GITHUB_HOST.webBase).toBe('https://github.com');
  });

  it('treats Gitea like Forgejo and names it', () => {
    expect(GIT_KIND_LABELS).toMatchObject({ gitea: 'Gitea', forgejo: 'Forgejo', gitlab: 'GitLab' });
    expect(GIT_WORDS.gitea).toMatchObject({ host: 'Gitea', request: 'pull request', requestMark: '#' });
    expect(routeOf('gitea', ['pulls', '3'])).toEqual({ kind: 'pull', id: '3' });
  });

  it('routes item paths, and knows plain Git has no pages', () => {
    expect(routeOf('gitlab', ['-', 'merge_requests', '7', 'diffs'])).toEqual({ kind: 'pull', id: '7' });
    expect(routeOf('github', ['releases', 'tag', 'web', 'v2'])).toEqual({ kind: 'release', id: 'web/v2' });
    expect(routeOf('github', ['releases', 'tag'])).toBeUndefined();
    expect(routeOf('forgejo', ['pull', '1'])).toBeUndefined();
  });
});
