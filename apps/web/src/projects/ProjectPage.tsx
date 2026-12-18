// A project's own page (`/p/<id>/<view>`): its tracked features, stats and the Git board.

import { lazy, Suspense, useEffect, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import type { AppUser, CanvasEntry, ProjectInfo } from '@lanka/core';
import { navigate, projectPath, type ProjectView } from '../router.ts';
import { ShellPortal } from '../shell/context.tsx';
import { PROJECT_EXPORT_HINT, projectExportUrl } from './ExportMenu.tsx';
import { openImport } from './ImportDialog.tsx';
import { hiddenUnder, useSidebarPrefs } from '../sidebar-prefs.ts';
import { markViewSeen, useBadges, viewCount } from '../notifications/badges.ts';
import { ViewCount } from './ViewCount.tsx';
import { viewsFor } from '../shell/project-views.ts';
import '../hosting/hosting.css';
import './project-page.css';

const ProjectFeatures = lazy(() => import('./ProjectFeatures.tsx').then((m) => ({ default: m.ProjectFeatures })));
const ProjectGit = lazy(() => import('./ProjectGit.tsx').then((m) => ({ default: m.ProjectGit })));
const ProjectStatsView = lazy(() => import('./ProjectStats.tsx').then((m) => ({ default: m.ProjectStatsView })));

interface Props {
  project: ProjectInfo;
  canvases: CanvasEntry[];
  onCreate(): void;
  me: AppUser;
  view: ProjectView;
  onOpenCanvas(id: string, node?: string): void;
}

export function ProjectPage({ project, canvases, onCreate, me, view, onOpenCanvas }: Props) {
  const badges = useBadges();
  const [prefs] = useSidebarPrefs();
  const hidden = hiddenUnder(prefs, project.id);
  const [nav, setNav] = useState<HTMLElement | null>(null);
  const here = viewCount(badges, project.id, view);
  useEffect(() => {
    markViewSeen(project.id, view, here);
  }, [project.id, view, here]);
  useEffect(() => {
    const on = nav?.querySelector<HTMLElement>('.is-on');
    if (!nav || !on) return;
    if (on.offsetLeft < nav.scrollLeft) nav.scrollLeft = on.offsetLeft;
    else if (on.offsetLeft + on.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = on.offsetLeft + on.offsetWidth - nav.clientWidth;
  }, [nav, view]);
  return (
    <main className="canvas-page project-page" tabIndex={-1}>
      {view !== 'features' && <h1 className="sr-only">{project.name}</h1>}
      <ShellPortal slot="page">
        <nav className="pp-tabs" aria-label="Project views" ref={setNav}>
          {viewsFor(project)
            .filter(({ view: v }) => v === view || !hidden.has(v))
            .map(({ view: v, label, icon: Icon }) => (
            <button key={v} className={v === view ? 'btn ghost is-on' : 'btn ghost'} aria-current={v === view ? 'page' : undefined} title={label} onClick={() => navigate(projectPath(project.id, v))}>
              <Icon size={14} /> <span className="pp-tab-label">{label}</span>
              {v !== view && viewCount(badges, project.id, v) > 0 && (
                <ViewCount
                  projectId={project.id}
                  view={v}
                  count={viewCount(badges, project.id, v)}
                  className="pp-count"
                  title={v === 'features' ? 'Items of yours others added, gave you or changed since you opened Tasks' : 'Canvases with changes since you last looked at them'}
                  label={`${viewCount(badges, project.id, v)} since you last looked`}
                />
              )}
            </button>
          ))}
        </nav>
      </ShellPortal>
      {project.myRole && (
        <ShellPortal slot="actions">
          {view === 'features' && project.canCreate && (
            <button className="btn small ghost pp-export" title="Issues from Jira, Linear, another CSV export or the linked repository, as tracked notes" onClick={() => openImport({ projectId: project.id, tab: 'tracker' })}>
              <Upload size={13} /> <span>Import issues</span>
            </button>
          )}
          <a className="btn small ghost pp-export" href={projectExportUrl(project.id)} download title={PROJECT_EXPORT_HINT}>
            <Download size={13} /> <span>Export project</span>
          </a>
        </ShellPortal>
      )}
      <Suspense fallback={null}>
        {view === 'features' && <ProjectFeatures key={project.id} project={project} canvases={canvases} onCreate={onCreate} me={me} onOpenCanvas={onOpenCanvas} />}
        {view === 'stats' && <ProjectStatsView key={project.id} project={project} onOpenCanvas={onOpenCanvas} />}
        {view === 'git' && <ProjectGit key={project.id} projectId={project.id} projectName={project.name} canManage={project.canManage} project={project} />}
      </Suspense>
    </main>
  );
}
