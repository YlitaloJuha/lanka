// project.json: a project folder's identity in the library (`library/<project>/project.json`, beside its canvas folders).
// Canonical encode, like canvas.json (format.ts); the engine reads it (`native/folders.rs`).

import { sanitizeFolderName, stableStringify } from './format.ts';

export const PROJECT_FILE = 'project.json';
const FALLBACK_NAME = 'Project';
/** Names a canvas folder uses inside itself: a project folder never takes one, so tools that skip them never skip a project. */
const CANVAS_PARTS = new Set(['files', 'text']);

/** A member's role on a host. */
const HOST_ROLES = ['owner', 'editor', 'viewer'] as const;

/** Where a hosted project lives (none for a local one), and this engine's role there as the host last said. */
export interface ProjectHost {
  url: string;
  projectId: string;
  role?: (typeof HOST_ROLES)[number];
  /** The host team the project is in, by name, as the host last said. */
  team?: string;
}

/** A hosted project this engine lost access to: a read-only copy, local from then on. */
export interface ProjectDetached {
  host: string;
  at: string;
  reason: 'removed' | 'deleted';
}

/** Identity only: everything else about a project lives in Lanka. Keys Lanka doesn't know are kept. */
export interface ProjectJson {
  id: string;
  name: string;
  host?: ProjectHost;
  detached?: ProjectDetached;
  [key: string]: unknown;
}

export const encodeProjectFile = (p: ProjectJson): string => stableStringify(p);

/** A project folder's name for a project name (the caller makes it unique). */
export function projectFolderName(name: string): string {
  const base = name.trim() ? sanitizeFolderName(name) : FALLBACK_NAME;
  return CANVAS_PARTS.has(base.toLowerCase()) ? `${base} project` : base;
}
