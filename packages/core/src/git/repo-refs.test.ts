import { describe, expect, it } from 'vitest';
import { githubRepo, type RepoLinkSpec } from './git-hosts.ts';
import { httpLinks, parseRepoRef, parseRepoRefKey } from './repo-refs.ts';

const R = 'Ann/Demo';

describe('repo refs', () => {
  it('reads pull requests, issues, commits, runs and releases of the linked repo', () => {
    expect(parseRepoRef('https://github.com/ann/demo/pull/12', R)).toEqual({ kind: 'pull', id: '12', key: 'pull:12' });
    expect(parseRepoRef('https://github.com/ann/demo/pull/12/files?diff=split#r1', R)?.key).toBe('pull:12');
    expect(parseRepoRef('https://www.github.com/ANN/DEMO/issues/7', R)?.key).toBe('issue:7');
    expect(parseRepoRef('https://github.com/ann/demo/commit/A7662C0D', R)).toEqual({ kind: 'commit', id: 'a7662c0d', key: 'commit:a7662c0d' });
    expect(parseRepoRef('https://github.com/ann/demo/actions/runs/103/job/9', R)?.key).toBe('run:103');
    expect(parseRepoRef('https://github.com/ann/demo/releases/tag/v0.1.0', R)?.key).toBe('release:v0.1.0');
    expect(parseRepoRef('https://github.com/ann/demo/releases/tag/web%2Fv2', R)?.key).toBe('release:web/v2');
  });

  it('leaves other repos, hosts and pages as plain links', () => {
    for (const url of [
      'https://github.com/ann/other/pull/12',
      'https://github.com/bea/demo/pull/12',
      'https://gitlab.com/ann/demo/pull/12',
      'https://github.com.evil.test/ann/demo/pull/12',
      'https://github.com:8443/ann/demo/pull/12',
      'ftp://github.com/ann/demo/pull/12',
      'https://github.com/ann/demo',
      'https://github.com/ann/demo/pulls',
      'https://github.com/ann/demo/pull/0',
      'https://github.com/ann/demo/pull/x',
      'https://github.com/ann/demo/commit/zzzzzzz',
      'https://github.com/ann/demo/commit/abc12',
      'https://github.com/ann/demo/blob/main/README.md',
      'not a url',
    ])
      expect(parseRepoRef(url, R), url).toBeUndefined();
  });

  it('checks keys from clients', () => {
    expect(parseRepoRefKey('pull:12')).toEqual({ kind: 'pull', id: '12', key: 'pull:12' });
    expect(parseRepoRefKey('commit:ABCDEF0')?.key).toBe('commit:abcdef0');
    for (const bad of ['pull:', ':12', 'pull:1x', 'tree:main', 'commit:xyz1234', 'release:a b', 'nothing']) expect(parseRepoRefKey(bad), bad).toBeUndefined();
  });
});

describe('links in text', () => {
  it('lists every http(s) link once, in order, without trailing punctuation, up to a cap', () => {
    expect(httpLinks('See https://github.com/a/b/pull/1, then https://github.com/a/b/pull/1. And https://example.com/x')).toEqual(['https://github.com/a/b/pull/1', 'https://example.com/x']);
    expect(httpLinks(Array.from({ length: 60 }, (_, i) => `https://e.test/${i}`).join(' '))).toHaveLength(50);
    expect(httpLinks('ftp://x.test/a and mailto:a@b.test')).toEqual([]);
  });
});

describe('any host', () => {
  const forgejo: RepoLinkSpec = { kind: 'forgejo', webBase: 'https://git.example.lan', path: 'team/lanka' };
  const subpath: RepoLinkSpec = { kind: 'forgejo', webBase: 'https://example.lan/git', path: 'team/lanka' };
  const gitlab: RepoLinkSpec = { kind: 'gitlab', webBase: 'https://gitlab.example.lan:8443', path: 'product/web/lanka' };
  const plain: RepoLinkSpec = { kind: 'git', webBase: 'https://git.example.lan', path: 'lanka' };

  it('reads each host kind’s web addresses', () => {
    const table: [RepoLinkSpec, string, string][] = [
      [forgejo, 'https://git.example.lan/team/lanka/pulls/12', 'pull:12'],
      [forgejo, 'https://git.example.lan/Team/Lanka/issues/5', 'issue:5'],
      [forgejo, 'https://git.example.lan/team/lanka/commit/a7662c0d', 'commit:a7662c0d'],
      [forgejo, 'https://git.example.lan/team/lanka/actions/runs/7', 'run:7'],
      [forgejo, 'https://git.example.lan/team/lanka/releases/tag/v1.0', 'release:v1.0'],
      [subpath, 'https://example.lan/git/team/lanka/pulls/3/files', 'pull:3'],
      [gitlab, 'https://gitlab.example.lan:8443/product/web/lanka/-/merge_requests/44', 'pull:44'],
      [gitlab, 'https://gitlab.example.lan:8443/product/web/lanka/-/issues/9#note_1', 'issue:9'],
      [gitlab, 'http://gitlab.example.lan:8443/product/web/lanka/-/commit/A7662C0', 'commit:a7662c0'],
      [gitlab, 'https://gitlab.example.lan:8443/product/web/lanka/-/pipelines/1001', 'run:1001'],
      [gitlab, 'https://gitlab.example.lan:8443/product/web/lanka/-/releases/v2.0', 'release:v2.0'],
    ];
    for (const [link, url, key] of table) expect(parseRepoRef(url, link)?.key, url).toBe(key);
  });

  it('leaves other hosts, ports, repos, groups and pages alone', () => {
    const none: [RepoLinkSpec, string][] = [
      [forgejo, 'https://github.com/team/lanka/pull/12'],
      [forgejo, 'https://git.example.lan/team/lanka/pull/12'],
      [forgejo, 'https://git.example.lan:3000/team/lanka/pulls/12'],
      [forgejo, 'https://other.example.lan/team/lanka/pulls/12'],
      [forgejo, 'https://git.example.lan/team/other/pulls/12'],
      [subpath, 'https://example.lan/team/lanka/pulls/3'],
      [gitlab, 'https://gitlab.example.lan/product/web/lanka/-/merge_requests/44'],
      [gitlab, 'https://gitlab.example.lan:8443/product/lanka/-/merge_requests/44'],
      [gitlab, 'https://gitlab.example.lan:8443/product/web/lanka/merge_requests/44'],
      [gitlab, 'https://gitlab.example.lan:8443/product/web/lanka/-/tree/main'],
      [plain, 'https://git.example.lan/lanka/commit/a7662c0d'],
    ];
    for (const [link, url] of none) expect(parseRepoRef(url, link), url).toBeUndefined();
  });

  it('keeps the owner/name forms as github.com', () => {
    for (const url of ['https://github.com/ann/demo/pull/12', 'https://www.github.com/ANN/DEMO/issues/7', 'https://github.com/ann/demo.git/commit/abcdef0'])
      expect(parseRepoRef(url, 'ann/demo')).toEqual(parseRepoRef(url, githubRepo('ann/demo')));
  });
});
