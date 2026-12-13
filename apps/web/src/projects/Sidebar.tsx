// The sidebar's project tree, and the Deleted dialog's trashed canvases and projects.

import { HealthMark } from './ProjectHealth.tsx';
import { useEffect, useMemo, useRef, useState, type AnchorHTMLAttributes, type ReactNode, type Ref } from 'react';
import { Eye, Layers, LayoutDashboard, FolderPlus, FolderX, GitBranch, LayoutTemplate, Pencil, Plus, RotateCcw, Settings2, SlidersHorizontal, Trash2, Wrench, X } from 'lucide-react';
import type { AppUser, CanvasEntry, CanvasOutline, LoadIssue, ProjectInfo, TrashedCanvas, TrashedProject } from '@lanka/core';
import { useOutlines } from '../markdown/outlines.ts';
import { canvasTree, holds, type CanvasTree } from './canvas-tree.ts';
import { RimMeter } from '../ui/RimMeter.tsx';
import { hiddenUnder, useSidebarPrefs, type SidebarPrefs, type SortKey } from '../sidebar-prefs.ts';
import { relativeTime } from '../ui/dates.ts';
import { canvasPath, projectPath, type ProjectView } from '../router.ts';
import { markViewSeen, useBadges, viewCount } from '../notifications/badges.ts';
import { PROJECT_VIEWS, viewsFor } from '../shell/project-views.ts';
import { ViewCount } from './ViewCount.tsx';
import { usePopover } from '../ui/usePopover.ts';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { CanvasCard } from '../ui/CanvasCard.tsx';

interface Props {
  canvases: CanvasEntry[];
  issues: LoadIssue[];
  projects: ProjectInfo[];
  selectedId?: string;
  /** The open project page, if any. */
  projectView?: { id: string; view: ProjectView };
  onProjectView(projectId: string, view: ProjectView): void;
  onSelect(id: string, node?: string): void;
  /** New canvas, optionally in a given project. */
  onCreate(projectId?: string): void;
  onNewProject?(): void;
  onProject(project: ProjectInfo): void;
  onRename(id: string, title: string): void;
  onDelete(entry: CanvasEntry): void;
  me: AppUser;
  onIssue(issue: LoadIssue): void;
}

const SORTERS: Record<SortKey, (a: CanvasEntry, b: CanvasEntry) => number> = {
  edited: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
  created: (a, b) => b.createdAt.localeCompare(a.createdAt),
  name: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }),
};

/** `list` in the order it had (`at`), new ones after: rows don't jump under the pointer. */
const keepOrder = (list: CanvasEntry[], at: Map<string, number>) => [...list].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity));

/** The sidebar's project tree: each project with its views (the ones not hidden) and canvases, shared canvases. */
export function ProjectsTree(props: Props & { prefs: SidebarPrefs }) {
  const { prefs } = props;
  const [folded, toggleFold] = useFolded();
  const [held, setHeld] = useState<{ sort: SortKey; at: Map<string, number> }>();
  const fresh = useMemo(() => [...props.canvases].sort(SORTERS[prefs.sort]), [props.canvases, prefs.sort]);
  const sorted = useMemo(() => (held?.sort === prefs.sort ? keepOrder(fresh, held.at) : fresh), [fresh, held, prefs.sort]);
  return (
    <nav
      className="sidebar-scroll"
      aria-label="Canvases"
      onPointerEnter={() => setHeld({ sort: prefs.sort, at: new Map(sorted.map((c, i) => [c.id, i])) })}
      onPointerLeave={() => setHeld(undefined)}
    >
      {props.projects.map((p) => (
        <ProjectSection key={p.id} project={p} closed={folded.has(p.id)} onToggle={() => toggleFold(p.id)} folded={folded} onFold={toggleFold} items={sorted.filter((c) => c.projectId === p.id)} {...props} />
      ))}
      {props.onNewProject && (
        <button data-intent="create" className="new-project" onClick={props.onNewProject}>
          <FolderPlus size={14} /> New project
        </button>
      )}
      {props.issues.length > 0 && (
        <section>
          <h2 className="section-title">Couldn't load</h2>
          {props.issues.map((i) => (
            <div key={i.folder} className="issue" title={i.message} role="button" tabIndex={0} onClick={() => props.onIssue(i)} onKeyDown={(e) => e.key === 'Enter' && props.onIssue(i)}>
              <span className="issue-text">
                <span className="issue-name">{i.folder}</span>
                <span className="issue-msg">{i.message}</span>
              </span>
              <span className="issue-action">
                <Wrench size={13} /> Fix
              </span>
            </div>
          ))}
        </section>
      )}
    </nav>
  );
}

export { useSidebarPrefs };

// --- Links ---

/** A real link (opens in a new tab with ⌘/Ctrl or the middle button); a plain click navigates in place. */
function NavLink({
  href,
  onGo,
  className,
  children,
  ...rest
}: { href: string; onGo(): void; className?: string; children: ReactNode; ref?: Ref<HTMLAnchorElement> } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick'>) {
  return (
    <a
      href={href}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onGo();
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

// --- View options ---

export function ViewOptions({ prefs, setPrefs }: { prefs: SidebarPrefs; setPrefs(p: Partial<SidebarPrefs>): void }) {
  const [open, setOpen] = useState(false);
  const box = usePopover(open, setOpen);
  return (
    <div className="popover-wrap" ref={box}>
      <button className={`icon ${open ? 'is-open' : ''}`} title="View options" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <SlidersHorizontal size={15} />
      </button>
      {open && (
        <div className="popover view-options">
          <div className="popover-label">Sort by</div>
          <div className="segmented">
            {(['edited', 'created', 'name'] as const).map((k) => (
              <button key={k} className={prefs.sort === k ? 'is-on' : ''} aria-pressed={prefs.sort === k} onClick={() => setPrefs({ sort: k })}>
                {k[0]!.toUpperCase() + k.slice(1)}
              </button>
            ))}
          </div>
          <div className="popover-label">Show</div>
          <Check label="Edited date" on={prefs.showEdited} onChange={(v) => setPrefs({ showEdited: v })} />
          <Check label="Created date" on={prefs.showCreated} onChange={(v) => setPrefs({ showCreated: v })} />
          <div className="popover-label">Project views</div>
          <p className="popover-note">For every project: here and in the page tabs. A project’s settings hide more.</p>
          {PROJECT_VIEWS.map(({ view, label }) => (
            <Check
              key={view}
              label={label}
              on={!prefs.hiddenViews.includes(view)}
              onChange={(v) => setPrefs({ hiddenViews: v ? prefs.hiddenViews.filter((x) => x !== view) : [...prefs.hiddenViews, view] })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Check({ label, on, onChange }: { label: string; on: boolean; onChange(v: boolean): void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

// --- Canvas list ---

const FOLDED_KEY = 'lanka.foldedProjects';
interface TrashProps {
  trash: TrashedCanvas[];
  trashedProjects: TrashedProject[];
  onRestore(c: TrashedCanvas): void;
  onPurge(c: TrashedCanvas): void;
  onRestoreProject(p: TrashedProject): void;
  onPurgeProject(p: TrashedProject): void;
}

/** The Deleted dialog: deleted canvases and projects, kept 30 days. */
export function TrashList({ trash, trashedProjects, onRestore, onPurge, onRestoreProject, onPurgeProject }: TrashProps) {
  return (
    <div className="sidebar-scroll">
      {trash.length + trashedProjects.length === 0 && <p className="empty-hint">The trash is empty.</p>}
      {trashedProjects.map((p) => (
        <div key={p.id} className="row row-tall row-trashed">
          <FolderX size={15} className="row-icon" />
          <span className="row-main">
            <span className="row-title">{p.name}</span>
            <span className="row-details">Project · deleted {relativeTime(p.deletedAt)}</span>
          </span>
          <span className="row-actions">
            <button className="icon" title="Restore the project" aria-label={`Restore ${p.name}`} onClick={() => onRestoreProject(p)}>
              <RotateCcw size={13} />
            </button>
            <button data-intent="delete" className="icon danger" title="Delete for good" aria-label={`Delete ${p.name} for good`} onClick={() => onPurgeProject(p)}>
              <X size={13} />
            </button>
          </span>
        </div>
      ))}
      {trash.map((c) => (
        <div key={c.id} className="row row-tall row-trashed">
          <Trash2 size={15} className="row-icon" />
          <span className="row-main">
            <span className="row-title">{c.title}</span>
            <span className="row-details">
              Deleted {relativeTime(c.deletedAt)}
              {c.deletedBy && ` by ${c.deletedBy}`}
            </span>
          </span>
          <span className="row-actions">
            <button className="icon" title="Restore" aria-label={`Restore ${c.title}`} onClick={() => onRestore(c)}>
              <RotateCcw size={13} />
            </button>
            <button data-intent="delete" className="icon danger" title="Delete for good" aria-label={`Delete ${c.title} for good`} onClick={() => onPurge(c)}>
              <X size={13} />
            </button>
          </span>
        </div>
      ))}
      <p className="empty-hint">Kept for 30 days.</p>
    </div>
  );
}

function useFolded(): [Set<string>, (id: string) => void] {
  const [folded, setFolded] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const toggle = (id: string) =>
    setFolded((f) => {
      const next = new Set(f);
      if (!next.delete(id)) next.add(id);
      localStorage.setItem(FOLDED_KEY, JSON.stringify([...next]));
      return next;
    });
  return [folded, toggle];
}

function Caret() {
  return (
    <svg className="caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M1.5 3h7L5 7.5z" />
    </svg>
  );
}

/** A canvas and, under it, the canvases its shapes hold. */
function Branch({ tree, outlines, folded, onFold, ...props }: Props & { entry: CanvasEntry; prefs: SidebarPrefs; tree: CanvasTree; outlines: ReadonlyMap<string, CanvasOutline>; folded: Set<string>; onFold(id: string): void; kid?: boolean }) {
  const { entry } = props;
  const kids = tree.kids.get(entry.id) ?? [];
  const shut = folded.has(entry.id);
  // Coming to a canvas inside opens the way to it; folding after that is yours
  useEffect(() => {
    if (folded.has(entry.id) && kids.some((k) => holds(tree, k, props.selectedId))) onFold(entry.id);
  }, [props.selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  const outline = outlines.get(entry.id);
  return (
    <div className="row-branch">
      <Row {...props} {...(kids.length ? { fold: { open: !shut, toggle: () => onFold(entry.id) } } : {})} {...(outline?.total ? { meter: { done: outline.done ?? 0, total: outline.total } } : {})} />
      {kids.length > 0 && !shut && (
        <div className="row-kids" role="group" aria-label={`Inside ${entry.title}`}>
          {kids.map((k) => (
            <Branch key={k.id} {...props} entry={k} kid tree={tree} outlines={outlines} folded={folded} onFold={onFold} />
          ))}
        </div>
      )}
    </div>
  );
}

function ProjectSection({ project, items, closed, onToggle, folded, onFold, ...props }: Props & { project: ProjectInfo; items: CanvasEntry[]; prefs: SidebarPrefs; closed: boolean; onToggle(): void; folded: Set<string>; onFold(id: string): void }) {
  const tree = useMemo(() => canvasTree(items), [items]);
  const inside = useMemo(() => [...tree.kids.values()].flat().map((c) => c.id), [tree]);
  const outlines = useOutlines(inside);
  const here = props.projectView?.id === project.id ? props.projectView.view : undefined;
  const badges = useBadges();
  const news = (badges.projects[project.id]?.changes ?? 0) + viewCount(badges, project.id, 'features');
  const hidden = hiddenUnder(props.prefs, project.id);
  const views = viewsFor(project).filter((v) => !hidden.has(v.view));
  return (
    <section className={`nav-project${here || items.some((c) => c.id === props.selectedId) ? ' is-current' : ''}`}>
      <div className={`project-head ${closed ? 'is-folded' : ''}`}>
        <button className="project-toggle" onClick={onToggle} aria-expanded={!closed} title={project.name}>
          <Layers className="project-glyph" size={16} aria-hidden />
          <span className="project-name">
            {project.name}
          </span>
          <HealthMark project={project} />
          <Caret />
          {closed && news > 0 && <span className="row-dot" aria-label="Changes since you last looked" title="Changes since you last looked" />}
        </button>
        <span className="row-actions">
          <button className="icon" title="Project settings" aria-label={`${project.name}: settings`} onClick={() => props.onProject(project)}>
            <Settings2 size={13} />
          </button>
        </span>
        {project.canCreate && (
          <button data-intent="create" className="icon project-add" title={`New canvas in ${project.name}`} aria-label={`New canvas in ${project.name}`} onClick={() => props.onCreate(project.id)}>
            <Plus size={14} />
          </button>
        )}
      </div>
      {!closed &&
        views.map(({ view, label, icon: Icon }) => (
          <div key={view} className={`row row-view ${here === view ? 'row-active' : ''}`}>
            <NavLink
              href={projectPath(project.id, view)}
              onGo={() => props.onProjectView(project.id, view)}
              className="row-link"
              aria-current={here === view ? 'page' : undefined}
              aria-label={`${project.name} ${label.toLowerCase()}`}
            >
              <Icon size={15} className="row-icon" />
              {view === 'git' ? (
                <Detail className="row-tip" side="right" tip={<GitCard repo={project.repo} />}>
                  <span className="row-title">{label}</span>
                  <GitMark repo={project.repo} />
                </Detail>
              ) : (
                <span className="row-title">{label}</span>
              )}
              {here !== view && viewCount(badges, project.id, view) > 0 && (
                <ViewCount
                  projectId={project.id}
                  view={view}
                  count={viewCount(badges, project.id, view)}
                  className="row-count"
                  title="Items of yours others added, gave you or changed since you opened Tasks"
                  label={`${viewCount(badges, project.id, view)} items of yours changed since you last looked`}
                />
              )}
            </NavLink>
          </div>
        ))}
      {!closed && tree.top.map((c) => <Branch key={c.id} entry={c} tree={tree} outlines={outlines} folded={folded} onFold={onFold} {...props} />)}
      {!closed && items.length === 0 && <p className="empty-hint">No canvases yet.</p>}
    </section>
  );
}

/** The Git row's mark: the build failed, or the link needs attention. */
function GitMark({ repo }: { repo: ProjectInfo['repo'] }) {
  if (!repo) return null;
  const broken = repo.status === 'auth' || repo.status === 'gone';
  if (!broken && repo.ci !== 'failure') return null;
  const text = broken ? 'The repository link needs attention' : `CI failed on ${repo.branch}`;
  return <span className="row-dot is-error" role="img" aria-label={text} />;
}

const REPO_STATUS: Record<NonNullable<ProjectInfo['repo']>['status'], string> = {
  syncing: 'Reading it for the first time',
  ok: 'Up to date',
  auth: 'The token was refused: link it again',
  gone: 'The repository is gone or out of reach',
  limited: 'Paused: the host’s rate limit',
  error: 'The last read failed; trying again',
};
const CI_TEXT = { success: 'Passed', failure: 'Failed', pending: 'Running', none: 'No checks' } as const;

/** The Git row's popover: which repository, whether its link works, CI on the default branch. */
function GitCard({ repo }: { repo: ProjectInfo['repo'] }) {
  if (!repo) return <DetailCard icon={<GitBranch size={13} aria-hidden />} title="No repository linked" sub="Link one to see its pull requests, CI and releases here" />;
  return (
    <DetailCard
      icon={<GitBranch size={13} aria-hidden />}
      title={repo.repo}
      aside={repo.host?.name}
      rows={[
        ['Link', REPO_STATUS[repo.status]],
        ['Branch', repo.branch],
        ['CI', `${CI_TEXT[repo.ci]}${repo.ci === 'none' ? '' : ` on ${repo.branch}`}`],
      ]}
    />
  );
}

function Row({ entry, selectedId, onSelect, onRename, onDelete, prefs, fold, meter, kid, ...props }: Props & { entry: CanvasEntry; prefs: SidebarPrefs; fold?: { open: boolean; toggle(): void }; meter?: { done: number; total: number }; kid?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.title);
  const link = useRef<HTMLAnchorElement>(null);
  // Escape removes the box, which fires a blur: that one mustn't save
  const cancelled = useRef(false);

  const startRename = () => {
    if (entry.myRole === 'viewer') return;
    cancelled.current = false;
    setDraft(entry.title);
    setEditing(true);
  };
  const commit = () => {
    if (cancelled.current) return;
    setEditing(false);
    const t = draft.trim();
    if (t && t !== entry.title) onRename(entry.id, t);
    setTimeout(() => link.current?.focus());
  };

  const project = props.projects.find((p) => p.id === entry.projectId)?.name;
  const details = [prefs.showEdited && `Edited ${relativeTime(entry.lastEdit?.at ?? entry.updatedAt)}`, prefs.showCreated && `Created ${relativeTime(entry.createdAt)}`].filter(Boolean);
  const active = entry.id === selectedId;
  const changed = useBadges().canvases[entry.id] ?? 0;
  // The red dot: changes that came after you last had the canvas open
  useEffect(() => {
    if (active) markViewSeen(entry.id, 'canvas', Math.max(changed, 0));
  }, [active, changed, entry.id]);

  return (
    <div className={`row ${details.length ? 'row-tall' : ''} ${active ? 'row-active' : ''} ${fold ? 'has-kids' : ''} ${kid ? 'row-kid' : ''}`}>
      {editing ? (
        <span className="row-link">
          {!kid && <LayoutDashboard size={15} className="row-icon" />}
          <input
            className="row-input bare"
            autoFocus
            value={draft}
            aria-label="Canvas name"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commit();
                setTimeout(() => link.current?.focus());
              }
              if (e.key === 'Escape') {
                cancelled.current = true;
                setEditing(false);
                setTimeout(() => link.current?.focus());
              }
            }}
          />
        </span>
      ) : (
        <Detail
          className="row-tip"
          side="right"
          tip={<CanvasCard entry={entry} {...(project ? { project } : {})} changed={active ? 0 : changed} {...(meter ? { meter } : {})} hint={entry.myRole === 'viewer' ? undefined : 'Double-click or F2 renames'} />}
        >
        <NavLink
          ref={link}
          href={canvasPath(entry.id)}
          onGo={() => onSelect(entry.id)}
          className="row-link"
          aria-current={active ? 'page' : undefined}
          {...(fold ? { 'aria-expanded': fold.open } : {})}
          onDoubleClick={startRename}
          onKeyDown={(e) => {
            if (e.key === 'F2') {
              e.preventDefault();
              startRename();
            }
            if (fold && !e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowLeft' ? fold.open : e.key === 'ArrowRight' && !fold.open)) {
              e.preventDefault();
              fold.toggle();
            }
          }}
        >
          {!kid && <LayoutDashboard size={15} className="row-icon" />}
          <span className="row-main">
            <span className="row-title">{entry.title}</span>
            {details.length > 0 && <span className="row-details">{details.join(' · ')}</span>}
          </span>
          {fold && (
            // A mouse's way to what ← and → do on the link
            <span
              className={`row-caret ${fold.open ? '' : 'is-folded'}`}
              title={fold.open ? 'Hide the canvases inside' : 'Show the canvases inside'}
              aria-hidden
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                fold.toggle();
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <Caret />
            </span>
          )}
          {fold && <span className="row-grow" />}
          {!active && changed > 0 && (
            <ViewCount
              projectId={entry.id}
              view="canvas"
              count={changed}
              className="row-count"
              title="Changes and comments by others since you last looked"
              label={`${changed} ${changed === 1 ? 'change' : 'changes'} since you last looked`}
            />
          )}
          {!active && changed < 0 && (
            <span className="row-count is-new" title="You haven't opened it yet">
              New
            </span>
          )}
          {meter && <RimMeter {...meter} />}
        </NavLink>
        </Detail>
      )}
      {fold && !editing && (
        <button type="button" className="sr-only row-fold" aria-expanded={fold.open} aria-label={`${fold.open ? 'Hide' : 'Show'} the canvases inside ${entry.title}`} onClick={fold.toggle}>
          {fold.open ? 'Hide' : 'Show'}
        </button>
      )}
      {entry.template && !editing && (
        <Detail className="row-private" label="Template" tip={<DetailCard icon={<LayoutTemplate size={13} aria-hidden />} title="A template" sub={`New canvas offers it ${entry.template.scope === 'all' ? 'in every project' : 'in this project'}`} />}>
          <LayoutTemplate size={12} />
        </Detail>
      )}
      {entry.myRole === 'viewer' && !editing && (
        <Detail className="badge" tip={<DetailCard icon={<Eye size={13} aria-hidden />} title="View only" sub="The project's host lets you read this canvas, not change it" />}>
          view
        </Detail>
      )}
      <span className="row-actions">
        {entry.myRole !== 'viewer' && (
          <button className="icon" title={`Rename ${entry.title}`} aria-label={`Rename ${entry.title}`} onClick={startRename}>
            <Pencil size={13} />
          </button>
        )}
        {entry.canManage && (
          <button data-intent="delete" className="icon danger" title="Delete" aria-label={`Delete ${entry.title}`} onClick={() => onDelete(entry)}>
            <Trash2 size={13} />
          </button>
        )}
      </span>
    </div>
  );
}
