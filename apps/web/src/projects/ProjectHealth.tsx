// A project's health as the sidebar shows it: the icon beside a project with an update and its detail card.

import { CircleAlert, CircleCheck, CircleX } from 'lucide-react';
import { type ProjectHealth, type ProjectInfo } from '@lanka/core';
import { useProjectUpdates } from '../data/project.ts';
import { formatFullDateTime, relativeTime } from '../ui/dates.ts';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { hostName } from '../hosting/host-sync.ts';
import './health.css';

export const HEALTH_LABELS: Record<ProjectHealth, string> = { 'on-track': 'On track', 'at-risk': 'At risk', 'off-track': 'Off track' };
const HEALTH_ICONS = { 'on-track': CircleCheck, 'at-risk': CircleAlert, 'off-track': CircleX } as const;

export function HealthIcon({ health, size = 14, label }: { health: ProjectHealth; size?: number; label?: string }) {
  const Icon = HEALTH_ICONS[health];
  return <Icon size={size} className={`lk-health is-${health}`} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })} />;
}

/** What a project's health means now: the latest update, who wrote it and when. */
export function HealthCard({ project, hint }: { project: ProjectInfo; hint?: string }) {
  const latest = useProjectUpdates(project.id)[0];
  const rows: [string, string][] = [];
  if (project.hosted) rows.push(['Team', project.hosted.team ? `${project.hosted.team} on ${hostName(project.hosted.host)}` : hostName(project.hosted.host)]);
  if (latest) rows.push(['Updated', `${relativeTime(latest.at)}${latest.name ? ` by ${latest.name}` : ''}`], ['At', formatFullDateTime(latest.at)]);
  return (
    <DetailCard icon={project.health ? <HealthIcon health={project.health} size={13} /> : undefined} title={project.health ? HEALTH_LABELS[project.health] : 'No update yet'} sub={latest?.text || undefined} rows={rows}>
      {hint}
    </DetailCard>
  );
}

/** The sidebar's mark beside a project with an update (inside the project's button, so not a stop of its own). */
export function HealthMark({ project }: { project: ProjectInfo }) {
  if (!project.health) return null;
  const text = `Health: ${HEALTH_LABELS[project.health]}`;
  return (
    <Detail className="lk-health-mark" tip={<HealthCard project={project} />}>
      <HealthIcon health={project.health} size={13} label={text} />
    </Detail>
  );
}

