// Implement…: what the page tells a person before a Claude Code session builds a Lanka item in its repository. The engine
// writes the session's prompt (`apps/engine-rs/src/native/git/implement.rs`).

export interface ImplementFacts {
  /** The note's address in Lanka. */
  noteUrl: string;
  /** The item's name: a note's title or a shape's label. */
  label: string;
  /** A shape in the note, `<diagram>:<id>`. */
  shape?: string;
  /** Words picked in the note. */
  words?: string;
  /** The repository's web address. */
  repoUrl: string;
  /** "pull request" or "merge request". */
  request: string;
  /** The new branch, ending in the note's `lk-` mark. */
  branch: string;
  /** The default branch. */
  from: string;
}

/** What the server gives a page: the facts, the whole prompt, and the repository's name and host to show. */
export interface ImplementBrief extends ImplementFacts {
  repo: string;
  host: string;
  prompt: string;
}

/** The hard requirement, in the person's words: the confirmation says this before anything starts. */
export const IMPLEMENT_NEEDS = 'Claude Code needs this repository on your computer, or git access to clone it. With neither, it stops, changes nothing and tells you what’s missing.';

/** What the session will and won't do, for the same confirmation. */
export const implementPromise = (request: string) => `It works on a new branch and puts the note’s link in the ${request}. It asks you before pushing and never merges.`;
