import { describe, expect, it } from 'vitest';
import { newIssueUrl } from './git-hosts.ts';
import { cleanBranchName, GIT_WRITE, switchLine } from './git-write.ts';

describe('git write-back', () => {
  it('checks branch names and writes the line that switches to one', () => {
    for (const ok of ['login-lk-1a2b3c4d', 'feature/login', 'v1.2_fix']) expect(cleanBranchName(` ${ok} `), ok).toBe(ok);
    for (const bad of ['', '../main', 'a..b', '/a', 'a/', 'a//b', '.hidden', 'a/.b', 'x.lock', 'x.lock/y', 'end.', '-dash', '@', 'has space', 'a~b', 'a^b', 'a:b', 'a?b', 'a*b', 'a[b', 'a\\b', 'x'.repeat(GIT_WRITE.branch + 1)])
      expect(cleanBranchName(bad), bad).toBeUndefined();
    expect(switchLine('x', false)).toBe('git switch -c x');
    expect(switchLine('x', true)).toBe('git fetch origin && git switch x');
  });

  it('fills in each host’s new-issue page', () => {
    const issue = { title: 'Login & SSO', body: 'Line one\nFrom Lanka' };
    expect(newIssueUrl({ kind: 'github', webBase: 'https://github.com', path: 'ann/demo' }, issue)).toBe('https://github.com/ann/demo/issues/new?title=Login+%26+SSO&body=Line+one%0AFrom+Lanka');
    expect(newIssueUrl({ kind: 'gitlab', webBase: 'https://lab.lan', path: 'team/sub/app' }, issue)).toBe(
      'https://lab.lan/team/sub/app/-/issues/new?issue%5Btitle%5D=Login+%26+SSO&issue%5Bdescription%5D=Line+one%0AFrom+Lanka',
    );
    expect(newIssueUrl({ kind: 'forgejo', webBase: 'https://git.lan/git', path: 'a/b' }, issue)).toMatch(/^https:\/\/git\.lan\/git\/a\/b\/issues\/new\?title=/);
    expect(newIssueUrl({ kind: 'git', webBase: 'https://g.lan', path: 'x' }, issue)).toBeUndefined();
    expect(new URL(newIssueUrl({ kind: 'github', webBase: 'https://github.com', path: 'a/b' }, { title: 't', body: 'b'.repeat(9000) })!).searchParams.get('body')).toHaveLength(4001);
  });
});
