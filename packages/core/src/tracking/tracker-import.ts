// Bringing a backlog from another tracker: Jira's and Linear's CSV exports, any CSV with a column mapping, and GitHub
// issues read through a project's linked repository. Readers turn each into `TrackerItem`s; the mapping (states,
// priorities, owners, milestones) turns those into note facts; a re-import updates what it made, by the original key,
// field by field: a field changed only in the tracker comes in, one changed in Lanka stays.
// Another tracker's CSV is one more `CSV_PROFILES` entry.

import { hashText } from '../base/hash.ts';
import type { TrackPriority, TrackState } from '../canvases/format.ts';
import type { MilestoneKind } from '../api.ts';

/** What one tracker import may hold. */
export const TRACKER_IMPORT = {
  /** A CSV file's size. */
  bytes: 10_000_000,
  items: 2000,
  columns: 300,
  /** One description, in characters (longer ones are cut). */
  text: 50_000,
  /** Rows shown in a preview. */
  rows: 200,
} as const;

export const TRACKER_SOURCES = ['jira', 'linear', 'csv', 'github'] as const;
export type TrackerSource = (typeof TRACKER_SOURCES)[number];
export const TRACKER_LABELS: Record<TrackerSource, string> = { jira: 'Jira', linear: 'Linear', csv: 'CSV', github: 'GitHub issues' };

/** What a CSV column can mean. */
export const CSV_FIELDS = ['key', 'title', 'description', 'status', 'statusCategory', 'type', 'assignee', 'priority', 'estimate', 'labels', 'start', 'due', 'parent', 'blockedBy', 'blocks', 'release', 'url', 'altId'] as const;
export type CsvField = (typeof CSV_FIELDS)[number];
export const CSV_FIELD_LABELS: Record<CsvField, string> = {
  key: 'Key',
  title: 'Title',
  description: 'Description',
  status: 'Status',
  statusCategory: 'Status category',
  type: 'Type',
  assignee: 'Assignee',
  priority: 'Priority',
  estimate: 'Estimate',
  labels: 'Labels',
  start: 'Start date',
  due: 'Due date',
  parent: 'Parent or epic',
  blockedBy: 'Blocked by',
  blocks: 'Blocks',
  release: 'Milestone, release or version',
  url: 'Link',
  altId: 'Other id',
};
/** A CSV field → the column (by its header) that holds it. Columns sharing a header are read together. */
export type CsvMapping = Partial<Record<CsvField, string>>;

/** A status → a state, or "don't import". A priority → a priority, or none. */
export type ImportState = TrackState | 'skip';
export type ImportPriority = TrackPriority | 'none';

/** One issue as a reader gives it, before the mapping. */
export interface TrackerItem {
  key: string;
  /** Another id rows may name it by (Jira's numeric issue id). */
  altId?: string;
  url?: string;
  title: string;
  /** Markdown. */
  text: string;
  /** As written; empty when the item has none. */
  status: string;
  category?: 'todo' | 'progress' | 'done' | 'cancelled';
  type?: string;
  /** A name, an email or a handle. */
  assignee?: string;
  priority?: string;
  estimate?: number;
  labels?: string[];
  start?: string;
  due?: string;
  /** Keys (or other ids). */
  parent?: string;
  blockedBy?: string[];
  blocks?: string[];
  release?: string;
  releaseDue?: string;
}

// --- Profiles: one per tracker's CSV ---

interface CsvProfile {
  source: Exclude<TrackerSource, 'github'>;
  /** Lower-case headers that tell this export apart; two or more must be there. */
  marks: string[];
  /** Lower-case headers per field, the best first; the generic list follows. */
  columns: Partial<Record<CsvField, string[]>>;
  markup: 'jira' | 'markdown' | 'html' | 'auto';
  /** An issue's address, with `{key}`, as a hint. */
  linkHint?: string;
  /** Fills what this export keeps in its own way. */
  fill?(item: TrackerItem, cell: (header: string) => string | undefined): void;
}

export const CSV_PROFILES: CsvProfile[] = [
  {
    source: 'jira',
    marks: ['issue key', 'summary', 'issue type', 'issue id', 'status category', 'fix versions', 'fix version/s', 'custom field (story points)', 'project key'],
    columns: { key: ['issue key'], altId: ['issue id'], title: ['summary'], parent: ['parent', 'parent id', 'parent key', 'custom field (epic link)'] },
    markup: 'jira',
    linkHint: 'https://your-site.atlassian.net/browse/{key}',
  },
  {
    source: 'linear',
    marks: ['team', 'cycle number', 'cycle name', 'project milestone', 'parent issue', 'triage', 'sla status', 'project id'],
    columns: { key: ['id'], title: ['title'], parent: ['parent issue'], start: ['started'], due: ['due date'], release: ['project milestone'] },
    markup: 'markdown',
    linkHint: 'https://linear.app/your-team/issue/{key}',
    fill(item, cell) {
      if (cell('canceled')) item.category = 'cancelled';
    },
  },
  { source: 'csv', marks: [], columns: {}, markup: 'auto' },
];

// --- GitHub issues ---

// --- The mapping's defaults ---

// --- Re-import: field by field ---

/** The facts an import writes on a note (refs as note ids). */
export interface ImportFacts {
  state?: TrackState;
  owner?: string;
  priority?: TrackPriority;
  estimate?: number;
  labels?: string[];
  start?: string;
  due?: string;
  milestones?: string[];
  parent?: string;
  blockedBy?: string[];
}
export const IMPORT_FACT_KEYS = ['state', 'owner', 'priority', 'estimate', 'labels', 'start', 'due', 'milestones', 'parent', 'blockedBy'] as const satisfies readonly (keyof ImportFacts)[];
export type ImportField = 'title' | 'text' | (typeof IMPORT_FACT_KEYS)[number];

/** What an import wrote last into a note: its title, a fingerprint of its text, its facts. */
export interface ImportedNote {
  title: string;
  hash: string;
  facts: ImportFacts;
}

export const importHash = (text: string) => hashText(text.replace(/\r\n?/g, '\n').trim());

const sameValue = (a: unknown, b: unknown): boolean => {
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).toLowerCase()).sort() : v === undefined || v === null || v === '' ? [] : undefined);
  const la = list(a);
  const lb = list(b);
  if (la && lb) return la.length === lb.length && la.every((x, k) => x === lb[k]);
  return a === b;
};

/** A re-import's change to one note: a field the tracker changed comes in unless Lanka changed it too (`kept`). */
export function importChanges(last: ImportedNote, next: { title: string; text: string; facts: ImportFacts }, now: { title: string; text: string; facts: ImportFacts }): { title?: string; text?: string; facts: Partial<Record<keyof ImportFacts, unknown>>; changed: ImportField[]; kept: ImportField[] } {
  const out: ReturnType<typeof importChanges> = { facts: {}, changed: [], kept: [] };
  const look = (field: ImportField, was: unknown, src: unknown, here: unknown, apply: () => void) => {
    if (sameValue(src, was) || sameValue(here, src)) return;
    if (sameValue(here, was)) {
      apply();
      out.changed.push(field);
    } else out.kept.push(field);
  };
  look('title', last.title, next.title, now.title, () => (out.title = next.title));
  look('text', last.hash, importHash(next.text), importHash(now.text), () => (out.text = next.text));
  for (const k of IMPORT_FACT_KEYS) look(k, last.facts[k], next.facts[k], now.facts[k], () => (out.facts[k] = next.facts[k] ?? null));
  return out;
}

// --- Layout: epics framed with their children, the rest in one frame ---

// --- What people and agents send and get ---

export interface TrackerInput {
  /** CSV: `auto` tells Jira and Linear apart by their columns. */
  source?: TrackerSource | 'auto';
  /** The CSV file's text. */
  text?: string;
  fileName?: string;
  /** A preview's `stash`: the same source again without sending it (15 minutes). */
  stash?: string;
  /** CSV columns by field, where the guess is wrong. */
  columns?: CsvMapping;
  github?: { state?: 'open' | 'all'; label?: string; milestone?: string };
  /** Into an existing canvas of the project; else a new one named `title`. */
  canvasId?: string;
  title?: string;
  /** By status as the tracker writes it. */
  states?: Record<string, ImportState>;
  /** By priority as the tracker writes it. */
  priorities?: Record<string, ImportPriority>;
  /** By assignee as the tracker writes it: a person's id, or '' for no owner. */
  owners?: Record<string, string>;
  /** An issue's address with `{key}`, for exports without links. */
  linkPattern?: string;
  /** Milestones the project lacks, to make first; `all` makes every one it can. */
  createMilestones?: { name: string; start?: string; due?: string }[] | 'all';
}

export type TrackerChange = 'add' | 'update' | 'same' | 'gone' | 'skip';

export interface TrackerRow {
  key: string;
  title: string;
  change: TrackerChange;
  /** Updates: the fields that change; `kept` the ones changed here and there, left as Lanka has them. */
  fields?: ImportField[];
  kept?: ImportField[];
  state?: TrackState;
  owner?: string;
  priority?: TrackPriority;
  estimate?: number;
  labels?: string[];
  due?: string;
  milestones?: string[];
  /** Keys. */
  parent?: string;
  blockedBy?: string[];
  url?: string;
  /** Updates: the canvas it is on, when not the target. */
  canvasTitle?: string;
}

export interface TrackerPreview {
  /** Send it back as `stash` to skip sending the source again. */
  stash: string;
  source: TrackerSource;
  columns?: string[];
  mapping?: CsvMapping;
  linkPattern?: string;
  linkHint?: string;
  /** Items read. */
  total: number;
  target: { canvasId?: string; title: string; isNew: boolean };
  /** Canvases holding items an earlier import made. */
  earlier: { canvasId: string; title: string; items: number; editable: boolean }[];
  counts: Record<TrackerChange, number> & { kept: number };
  statuses: { name: string; items: number; state: ImportState }[];
  priorities: { name: string; items: number; priority: ImportPriority }[];
  /** Assignees as written, and whom they matched among `candidates`. */
  people: { name: string; items: number; userId?: string; how?: 'email' | 'name' | 'handle' | 'chosen' }[];
  candidates: { id: string; name: string; email?: string }[];
  milestones: { name: string; kind: MilestoneKind; items: number; exists: boolean; closed?: boolean; due?: string; create?: boolean; canCreate: boolean }[];
  /** At most `TRACKER_IMPORT.rows`, changes first. */
  rows: TrackerRow[];
  frames: number;
  warnings: string[];
}

export interface TrackerResult extends TrackerPreview {
  done: true;
  canvasId: string;
  canvasTitle: string;
  made: number;
  updated: number;
  /** Keys of notes someone was editing: try again. */
  held: string[];
  milestonesMade: string[];
}
