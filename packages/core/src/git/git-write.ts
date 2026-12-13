// Git write-back (G6): an issue or a branch made from a tracked item. The issue's title and body (a short excerpt and a
// link back to the note, so the issue ties to it), the branch's name (ending in `lk-<note>`, so its pull or merge
// requests tie back), the git line to switch to it, and the limits. The server and the browser share these.


export const GIT_WRITE = { title: 256, body: 8000, branch: 100, excerpt: 600 } as const;

/** A branch name Git and hosts accept (letters, digits, `.`, `_`, `-` and `/`; Git's own rules), or undefined. */
export function cleanBranchName(input: string): string | undefined {
  const name = input.trim();
  if (!name || name.length > GIT_WRITE.branch || !/^[A-Za-z0-9._/-]+$/.test(name)) return undefined;
  if (/(^|\/)\.|\.\.|\/\/|^\/|\/$|\.lock$|\.$|^-|^@$/.test(name) || name.split('/').some((p) => p.endsWith('.lock'))) return undefined;
  return name;
}

/** The line that puts a coder on the branch: a new one locally, or the one made on the host. */
export const switchLine = (name: string, onHost: boolean) => (onHost ? `git fetch origin && git switch ${name}` : `git switch -c ${name}`);
