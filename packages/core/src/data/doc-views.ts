// What a project doc's threads, votes and milestones look like to the app and the API: one reading for the
// engine's routes and the web app, which reads the docs itself.

import type * as Y from 'yjs';
import type { Comment, CommentFile, CommentThread, EstimateUnit, ItemVotes, Milestone, MilestoneProgress } from '../api.ts';
import { todayIso } from '../canvases/format.ts';
import { daysLeft, milestoneProgress, milestoneState } from '../tracking/milestones.ts';
import { milestonesOf, threadsOf, votesOf, type DocComment, type DocFile, type DocThread, type ProjectMilestone } from './project-doc.ts';

/** The name shown when the doc kept none (a comment moved in without one). */
export const NO_NAME = 'Former member';

const plainFile = ({ sha256: _sha, ...f }: DocFile): CommentFile => f;

export const commentView = (t: DocThread, c: DocComment, first: boolean): Comment => ({
  id: c.id,
  threadId: t.id,
  nodeId: t.nodeId,
  authorId: c.by,
  authorName: c.name ?? NO_NAME,
  text: c.deleted ? '' : c.text,
  at: c.at,
  ...(c.editedAt ? { editedAt: c.editedAt } : {}),
  ...(c.deleted ? { deleted: true } : {}),
  ...(c.agent ? { agent: true } : {}),
  ...(c.area && !first ? { area: c.area } : {}),
  ...(c.files.length && !c.deleted ? { files: c.files.map(plainFile) } : {}),
});

/** Written by the person who started the ask, themselves (not through an agent). */
export const isOwners = (c: DocComment, root: DocComment) => c.by === root.by && !c.agent;

/** The person's last word and the agent's, in an ask. */
export function askTimes(t: DocThread): { own: string | null; agent: string | null } {
  const root = t.comments[0]!;
  const own = t.comments.filter((c) => isOwners(c, root)).at(-1)?.at ?? null;
  const agent = t.comments.filter((c) => c.agent === t.ask?.agent).at(-1)?.at ?? null;
  return { own, agent };
}

export function threadView(t: DocThread): CommentThread & { canvasId: string } {
  const out: CommentThread & { canvasId: string } = {
    id: t.id,
    canvasId: t.canvasId,
    nodeId: t.nodeId,
    ...(t.resolved ? { resolvedAt: t.resolved.at, resolvedBy: t.resolved.name ?? t.resolved.by } : {}),
    ...(t.quote ? { quote: t.quote } : {}),
    comments: t.comments.map((c, i) => commentView(t, c, i === 0)),
  };
  if (t.ask) {
    const { own, agent } = askTimes(t);
    const ownAt = own ?? t.comments[0]!.at;
    const delivered = t.ask.delivered;
    out.ask = {
      tokenId: t.ask.agent,
      agentName: t.ask.name ?? 'Agent',
      ...(t.ask.area ? { area: t.ask.area } : {}),
      state: agent && agent >= ownAt && !(delivered && ownAt > delivered) ? 'answered' : 'waiting',
      pickedUp: !!delivered && delivered >= ownAt,
    };
  }
  return out;
}

/** A canvas's threads, oldest first. */
export const canvasThreads = (doc: Y.Doc, canvasId: string): CommentThread[] =>
  threadsOf(doc, canvasId).map((t) => {
    const { canvasId: _c, ...thread } = threadView(t);
    return thread;
  });

/** Votes per item of a canvas as `userId` sees them (their own marked), in the order the first votes came. */
export function canvasVotes(doc: Y.Doc, canvasId: string, userId: string): ItemVotes[] {
  return votesOf(doc, canvasId)
    .map((i) => ({ nodeId: i.nodeId, key: i.shape, count: i.votes.length, mine: i.votes.some((v) => v.person === userId), voters: i.votes.map((v) => ({ id: v.person, name: v.name ?? v.person })), first: i.votes[0]!.at }))
    .sort((a, b) => a.first.localeCompare(b.first))
    .map(({ first: _first, ...v }) => v);
}

/** A milestone as the app shows it; `progress` comes from the items (the engine's index). */
export function milestoneView(projectId: string, m: ProjectMilestone, o: { progress?: MilestoneProgress; estimateUnit?: EstimateUnit; today?: string } = {}): Milestone {
  const today = o.today ?? todayIso();
  const dates = { ...(m.start ? { start: m.start } : {}), ...(m.due ? { due: m.due } : {}), ...(m.closedAt ? { closedAt: m.closedAt } : {}) };
  const left = daysLeft(dates, today);
  return {
    id: m.id,
    projectId,
    name: m.name,
    kind: m.kind,
    ...(m.start ? { start: m.start } : {}),
    ...(m.due ? { due: m.due } : {}),
    ...(m.tag ? { tag: m.tag } : {}),
    ...(m.goal ? { goal: m.goal } : {}),
    state: milestoneState(dates, today),
    ...(left !== undefined ? { daysLeft: left } : {}),
    ...(m.closedAt ? { closedAt: m.closedAt } : {}),
    ...(m.closedBy ? { closedBy: m.closedBy.name } : {}),
    ...(m.shipped ? { shipped: m.shipped } : {}),
    ...(m.aliases.length ? { aliases: m.aliases } : {}),
    progress: o.progress ?? milestoneProgress([], today),
    ...(o.estimateUnit && o.estimateUnit !== 'days' ? { estimateUnit: o.estimateUnit } : {}),
    createdAt: m.createdAt ?? '',
    updatedAt: m.updatedAt ?? m.createdAt ?? '',
  };
}

/** The project's milestones in its order, closed ones last (latest closed first). */
export function projectMilestones(doc: Y.Doc, projectId: string, o: { progress?: Map<string, MilestoneProgress>; estimateUnit?: EstimateUnit; today?: string } = {}): Milestone[] {
  const out = milestonesOf(doc).map((m) => milestoneView(projectId, m, { progress: o.progress?.get(m.id), estimateUnit: o.estimateUnit, today: o.today }));
  return [...out.filter((m) => !m.closedAt), ...out.filter((m) => m.closedAt).sort((a, b) => b.closedAt!.localeCompare(a.closedAt!))];
}
