import { backFromMissing } from './markdown/lens.ts';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Bot, ChartNoAxesColumn, FolderPlus, Info, ListTodo, PanelRight, Palette as PaletteIcon, Plug, Plus, CircleHelp, KeyRound, Settings, Trash2, X } from 'lucide-react';
import { hostOf, wordsOf, type AppNotification, type AppUser, type CanvasEntry, type LoadIssue, type ProjectInfo, type SessionInfo } from '@lanka/core';
import { ApiError, api } from './api.ts';
import { CanvasPage } from './canvas/CanvasPage.tsx';
// The lazy Settings and Git pages' styles keep their place in the first stylesheet
import './agents/spec-rules.css';
import './projects/git.css';
import './projects/templates.css';
import './hosting/hosting.css';
import './onboarding/onboarding.css';
import './tasks/tasks.css';
import { IssueDialog } from './canvas/IssueDialog.tsx';
import { FirstStart } from './onboarding/FirstStart.tsx';
import { canvasPath, decodePart, navigate, projectPath, replacePath, useCanvasRoute, useSettingsRoute, usePathname, useProjectRoute, type ProjectView } from './router.ts';
import { onHint, startMe } from './data/me.ts';
import { asIn, purgeCanvas, refreshLibrary, refreshLibrarySoon, renameCanvas, restoreCanvas, startLibrary, trashCanvas, useLibrary, useLibraryRefreshOnFocus } from './data/library.ts';
import { AgentsWindow } from './agents/AgentsWindow.tsx';
import { openAsk, openChat, openReport } from './agents/useReports.ts';
import { TourHost } from './onboarding/Tour.tsx';
import { Toasts, useNotifications, workspaceInbox } from './notifications/Bell.tsx';
import { CreateCanvasDialog } from './projects/CreateCanvasDialog.tsx';
import { closeImport, ImportDialog, useImportRequest } from './projects/ImportDialog.tsx';
import { TemplateDialog } from './projects/TemplateDialog.tsx';
import { ProjectPage } from './projects/ProjectPage.tsx';
import { NewProjectDialog, ProjectDialog } from './projects/ProjectDialog.tsx';
import { JoinPage } from './hosting/JoinPage.tsx';
import { SyncConflicts } from './hosting/SyncConflicts.tsx';
import { TokensDialog } from './agents/TokensDialog.tsx';
import { HelpDialog } from './shell/HelpDialog.tsx';
import { AboutHost, showAbout } from './shell/AboutDialog.tsx';
import { LookDialog } from './shell/LookDialog.tsx';
import { ProjectsTree, TrashList, useSidebarPrefs, ViewOptions } from './projects/Sidebar.tsx';
import { ShellPortal, ShellProvider, useShell } from './shell/context.tsx';
import { useWorkspaces, WorkspaceRail, WorkspaceHome, WorkspacePeople } from './shell/Workspaces.tsx';
import { Nav } from './shell/Nav.tsx';
import { Palette, type Command } from './shell/Palette.tsx';
import { modKey } from './shell/PageHead.tsx';
import { Shell } from './shell/Shell.tsx';
import type { ShellContext } from './shell/types.ts';
import { Modal } from './ui/Modal.tsx';
import { askConfirm } from './ui/confirm.tsx';
import { RepoContext } from './ui/RepoChip.tsx';
import { ImplementHost } from './tasks/ImplementDialog.tsx';
import { ItemGitHost } from './tasks/ItemGitDialog.tsx';
import { Logo, Wordmark } from './ui/Logo.tsx';
import { dialogOpen } from './ui/Modal.tsx';
import { TipHost } from './onboarding/Tips.tsx';
import { startLookSync } from './shell/look-sync.ts';
import { Landing } from './onboarding/Landing.tsx';
import { loadOnboarding, showNote } from './shell/onboarding.ts';
import { useTasksBadge } from './tasks/useMyTasks.ts';
import { Loading } from './ui/Throbber.tsx';

const ProviderSetup = lazy(() => import('./agents/ConnectAi.tsx').then((m) => ({ default: m.ConnectAi })));
const SettingsPage = lazy(() => import('./hosting/SettingsPage.tsx').then((m) => ({ default: m.SettingsPage })));
const MyTasks = lazy(() => import('./tasks/MyTasks.tsx'));

// Last session and canvas list, so a canvas cached in this browser still opens while the server can't be reached
const SESSION_KEY = 'lanka.session';
/** No answer, or a proxy (Vite, Caddy) saying the server is down. */
const offline = (e: unknown) => e instanceof TypeError || (e instanceof ApiError && (e.status === 0 || (e.status >= 502 && e.status <= 504)));

export function App() {
  const [session, setSession] = useState<SessionInfo>();
  const [error, setError] = useState<string>();

  const loadSession = useCallback(() => {
    api.session().then(
      (s) => {
        localStorage.setItem(SESSION_KEY, JSON.stringify(s));
        setSession(s);
      },
      (e: Error) => {
        const last = offline(e) && localStorage.getItem(SESSION_KEY);
        if (last) setSession(JSON.parse(last) as SessionInfo);
        else setError(e.message);
      },
    );
  }, []);

  useEffect(() => loadSession(), [loadSession]);

  if (!session) return <main className="auth">{error ? <p className="form-error" role="alert">{error}</p> : <p className="muted"><Loading /></p>}</main>;
  return (
    <>
      {session.firstStart ? (
        <FirstStart onDone={loadSession} providers={(clis) => (
          <Suspense fallback={<Loading />}>
            <ProviderSetup initial={clis} onStart={loadSession} />
          </Suspense>
        )} />
      ) : <Workspace key={session.user.id} me={session.user} />}
      <AboutHost onSettings={session.firstStart ? undefined : () => navigate('/settings')} />
    </>
  );
}

function Workspace({ me }: { me: AppUser }) {
  const siteName = 'Lanka';
  const newProject = () => setDialog('newProject');

  // ? opens Help (not while typing or in a dialog)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
      if (e.key === '?' && !typing && !e.metaKey && !e.ctrlKey && !dialogOpen()) {
        e.preventDefault();
        setDialog('help');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const settingsRoute = useSettingsRoute();
  const settings = settingsRoute !== undefined;
  const pathname = usePathname();
  const tasksPage = pathname === '/tasks';
  const joinPage = pathname === '/join';
  const shared = useLibrary();
  const { trash, trashedProjects, loaded } = shared;
  // The open canvas's title as it's typed, before the engine's save reaches its project doc
  const [typed, setTyped] = useState<Record<string, string>>({});
  const library = useMemo(
    () => ({ ...shared, canvases: Object.keys(typed).length ? shared.canvases.map((c) => (typed[c.id] !== undefined ? { ...c, title: typed[c.id]! } : c)) : shared.canvases }),
    [shared, typed],
  );
  const [error, setError] = useState<string>();
  useEffect(() => setError(shared.error), [shared.error]);
  const [dialog, setDialog] = useState<
    | 'look'
    | 'help'
    | 'tokens'
    | 'newProject'
    | 'deleted'
    | { issue: LoadIssue }
    | { create: string | undefined }
    | { duplicate: CanvasEntry }
    | { template: CanvasEntry }
    | { import: string | undefined }
    | { project: ProjectInfo }
  >();
  const importAsked = useImportRequest();
  const selectedId = useCanvasRoute();
  const projectRoute = useProjectRoute();
  const [prefs, setPrefs] = useSidebarPrefs();
  // An old project Changes, Chat or Files address opens Tasks
  useEffect(() => {
    const old = /^\/p\/([^/]+)\/(?:changes|chat|files)$/.exec(location.pathname);
    const id = old && decodePart(old[1]!);
    if (id) replacePath(projectPath(id, 'features'));
  }, []);

  const refresh = refreshLibrary;
  useEffect(() => startLibrary(me), [me]);
  // The person's own doc: notifications, prefs, chats; the engine's hints ride on it
  useEffect(() => startMe(), []);
  useLibraryRefreshOnFocus();
  useEffect(() => {
    // Projects made or joined elsewhere (an agent, a host): the list comes again
    const off = onHint('library', () => refreshLibrarySoon(0));
    // A project's Git board changed: its CI and status ride on the access list
    const offRepo = onHint('repo', () => refreshLibrarySoon(200));
    return () => {
      off();
      offRepo();
    };
  }, []);

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const onTitleChange = useCallback((id: string, title: string) => setTyped((t) => (t[id] === title ? t : { ...t, [id]: title })), []);
  // Once the doc has the typed title, the doc speaks again
  useEffect(() => {
    const done = Object.keys(typed).filter((id) => shared.canvases.find((c) => c.id === id)?.title === typed[id]);
    if (done.length) setTyped((t) => Object.fromEntries(Object.entries(t).filter(([id]) => !done.includes(id))));
  }, [shared.canvases, typed]);

  const selected = library.canvases.find((c) => c.id === selectedId);
  const openProject = projectRoute && library.projects.find((p) => p.id === projectRoute.id);

  useEffect(() => {
    const page = selected?.title ?? openProject?.name;
    document.title = page ? `${page} · ${siteName}` : siteName;
  }, [selected, openProject?.name, siteName]);

  const deleteCanvas = (c: CanvasEntry) =>
    run(async () => {
      if (!(await askConfirm(`Move “${c.title}” to the trash? You can restore it for 30 days.`, { ok: 'Move to trash', danger: true }))) return;
      trashCanvas(c.id);
      if (c.id === selectedId) navigate('/');
    });

  // --- What the shell shows ---

  const page: ShellContext['page'] = tasksPage || joinPage ? 'tasks' : projectRoute ? 'project' : selectedId && selected ? 'canvas' : 'empty';
  const contextProject = page === 'project' ? openProject : page === 'canvas' ? library.projects.find((p) => p.id === selected?.projectId) : undefined;
  // Links into the linked repo become chips for the project in view
  const repoSummary = contextProject?.repo;
  const repoContext = useMemo(
    () => (repoSummary && contextProject ? { projectId: contextProject.id, link: hostOf(repoSummary), words: wordsOf(repoSummary) } : null),
    [contextProject?.id, repoSummary?.repo, repoSummary?.host?.webBase, repoSummary?.host?.name, repoSummary?.words?.host], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const onNotification = useCallback(
    (n: AppNotification) => {
      if (n.kind === 'git' && n.data.projectId) navigate(projectPath(n.data.projectId, 'git'));
      else if (n.kind === 'milestone' && n.data.projectId) navigate(`${projectPath(n.data.projectId, 'features')}${n.data.milestoneId ? `?milestone=${encodeURIComponent(n.data.milestoneId)}` : ''}`);
      else if (n.kind === 'watch' && n.data.threadId) openReport(n.data.threadId);
      else if (n.kind === 'chat' || (n.kind === 'agent' && n.data.chatId)) openChat(n.data.chatId);
      else if (n.kind === 'agent') openAsk(n.data.threadId);
      else if (n.kind === 'backup' || n.kind === 'alert') navigate('/settings/backups');
      else if ((n.kind === 'mention' || n.kind === 'reply') && n.data.canvasId && n.data.nodeId && n.data.threadId) {
        showNote(n.data.canvasId, { nodeId: n.data.nodeId, thread: n.data.threadId });
        void refresh().then(() => navigate(canvasPath(n.data.canvasId!)));
      } else if (n.data.canvasId) void refresh().then(() => navigate(canvasPath(n.data.canvasId!, n.data.nodeId)));
    },
    [refresh],
  );
  const notes = useNotifications(onNotification);
  const workspaces = useWorkspaces(me.id, settings ? 'settings' : joinPage ? 'join' : '', library.projects, library.canvases, notes.items, contextProject?.id, selected?.id);
  const scope = workspaces.active;
  // No canvases yet (a first run, or all of them gone): the New canvas prompt, once a visit
  const canStart = scope.projects.some((p) => p.canCreate);
  const prompted = useRef(false);
  useEffect(() => {
    if (settings || workspaces.restoring || prompted.current || !loaded || shared.error || pathname !== '/') return;
    prompted.current = true;
    if (!scope.host && !library.canvases.length && canStart && !dialogOpen()) setDialog({ create: undefined });
  }, [settings, workspaces.restoring, scope.host, loaded, shared.error, pathname, library.canvases.length, canStart]);
  const tasksBadge = useTasksBadge(workspaces.includes);
  const ctx = useMemo<ShellContext>(
    () => ({
      me,
      ...(contextProject
        ? {
            project: {
              id: contextProject.id,
              name: contextProject.name,
              ...(contextProject.myRole ? { role: contextProject.myRole } : {}),
              ...(contextProject.repo ? { repo: contextProject.repo } : {}),
              ...(contextProject.estimateUnit ? { estimateUnit: contextProject.estimateUnit } : {}),
            },
          }
        : {}),
      ...(page === 'canvas' && selected ? { canvas: { id: selected.id, title: selected.title, role: selected.myRole ?? 'editor' } } : {}),
      page,
    }),
    [me, page, contextProject?.id, contextProject?.name, contextProject?.myRole, contextProject?.repo, contextProject?.estimateUnit, selected?.id, selected?.title, selected?.myRole], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const tree = {
    canvases: scope.canvases,
    issues: scope.host ? [] : library.issues,
    projects: scope.projects,
    selectedId,
    projectView: projectRoute,
    onProjectView: (id: string, view: ProjectView) => navigate(projectPath(id, view)),
    me,
    onSelect: (id: string, node?: string) => navigate(canvasPath(id, node)),
    onCreate: (projectId?: string) => setDialog({ create: projectId }),
    onNewProject: scope.host ? undefined : newProject,
    onProject: (project: ProjectInfo) => setDialog({ project }),
    onRename: (id: string, title: string) => run(async () => renameCanvas(id, title)),
    onDelete: deleteCanvas,
    onIssue: (issue: LoadIssue) => setDialog({ issue }),
  };

  const overlays = (
    <>
      {error && (
        <div className="error-toast" role="alert">
          <span>{error}</span>
          <button className="icon" title="Dismiss" onClick={() => setError(undefined)}>
            <X size={13} />
          </button>
        </div>
      )}
      <Toasts notes={notes} />
      <TipHost />
      <ItemGitHost />
      <ImplementHost />
      {dialog === 'help' && <HelpDialog onClose={() => setDialog(undefined)} />}
      {dialog === 'tokens' && <TokensDialog onClose={() => setDialog(undefined)} />}
      {dialog === 'look' && (
        <LookDialog
          onClose={() => {
            setDialog(undefined);
            setTimeout(() => document.querySelector<HTMLElement>('[data-tour="profile"]')?.focus());
          }}
        />
      )}
      {typeof dialog === 'object' && 'issue' in dialog && (
        <IssueDialog
          issue={dialog.issue}
          onClose={() => setDialog(undefined)}
          onFixed={(entry) => {
            setDialog(undefined);
            void refresh().then(() => navigate(canvasPath(entry.id)));
          }}
        />
      )}
      {typeof dialog === 'object' && 'create' in dialog && (
        <CreateCanvasDialog
          projects={scope.projects}
          projectId={dialog.create}
          onJoin={
            library.canvases.length
              ? undefined
              : () => {
                  setDialog(undefined);
                  navigate('/join');
                }
          }
          onClose={() => setDialog(undefined)}
          onCreated={(entry) => {
            setDialog(undefined);
            void refresh().then(() => navigate(canvasPath(entry.id)));
          }}
          onImport={(projectId) => setDialog({ import: projectId })}
        />
      )}
      {typeof dialog === 'object' && 'duplicate' in dialog && (
        <CreateCanvasDialog
          projects={library.projects}
          duplicate={dialog.duplicate}
          destinations={workspaces.destinations}
          onClose={() => setDialog(undefined)}
          onCreated={(entry) => {
            setDialog(undefined);
            void refresh().then(() => navigate(canvasPath(entry.id)));
          }}
          onImport={(projectId) => setDialog({ import: projectId })}
        />
      )}
      {typeof dialog === 'object' && 'template' in dialog && (
        <TemplateDialog
          entry={library.canvases.find((c) => c.id === dialog.template.id) ?? dialog.template}
          projectName={library.projects.find((p) => p.id === dialog.template.projectId)?.name ?? 'its project'}
          onClose={() => setDialog(undefined)}
          onSaved={() => {
            setDialog(undefined);
            void refresh();
          }}
        />
      )}
      {typeof dialog === 'object' && 'import' in dialog && (
        <ImportDialog
          destinations={workspaces.destinations}
          canvases={library.canvases}
          projectId={dialog.import}
          onClose={() => setDialog(undefined)}
          onDone={(id) => {
            setDialog(undefined);
            void refresh().then(() => navigate(canvasPath(id)));
          }}
        />
      )}
      {importAsked && (
        <ImportDialog
          destinations={workspaces.destinations}
          canvases={library.canvases}
          projectId={importAsked.projectId}
          canvasId={importAsked.canvasId}
          tab={importAsked.tab}
          onClose={closeImport}
          onDone={(id) => {
            closeImport();
            void refresh().then(() => navigate(canvasPath(id)));
          }}
        />
      )}
      {dialog === 'newProject' && (
        <NewProjectDialog
          onClose={() => setDialog(undefined)}
          onCreated={(project) => void refresh().then(() => setDialog({ project }))}
          onImported={(projectId) => {
            setDialog(undefined);
            void refresh().then(() => navigate(projectPath(projectId, 'features')));
          }}
        />
      )}
      {typeof dialog === 'object' && 'project' in dialog && (
        <ProjectDialog
          project={library.projects.find((p) => p.id === dialog.project.id) ?? dialog.project}
          onClose={() => setDialog(undefined)}
          onChanged={() => void refresh()}
          onFirstCanvas={library.canvases.some((c) => c.projectId === dialog.project.id) ? undefined : () => setDialog({ create: dialog.project.id })}
        />
      )}
    </>
  );

  const trashList = (
    <TrashList
      trash={trash.filter(workspaces.includes)}
      trashedProjects={scope.host ? [] : trashedProjects}
      onRestoreProject={(p) =>
        run(async () => {
          await api.restoreProject(p.id);
          await refresh();
        })
      }
      onPurgeProject={(p) =>
        run(async () => {
          if (!(await askConfirm(`Delete the project “${p.name}” for good? This can't be undone.`, { ok: 'Delete for good', danger: true }))) return;
          await api.purgeProject(p.id);
          await refresh();
        })
      }
      onRestore={(c) =>
        run(async () => {
          restoreCanvas(c.id);
          setDialog(undefined);
          navigate(canvasPath(c.id));
        })
      }
      onPurge={(c) =>
        run(async () => {
          if (!(await askConfirm(`Delete “${c.title}” for good? This can't be undone.`, { ok: 'Delete for good', danger: true }))) return;
          purgeCanvas(c.id);
        })
      }
    />
  );

  const nav = (
    <Nav
      workspace={scope.host ? scope.name : undefined}
      members={<WorkspacePeople key={scope.key} space={scope} />}
      showWorkspaces={workspaces.hidden ? workspaces.toggle : undefined}
      me={me}
      notes={workspaceInbox(notes, workspaces.includes)}
      projects={scope.projects}
      tasksBadge={tasksBadge}
      onPersonalize={() => setDialog('look')}
      onHelp={() => setDialog('help')}
      onDeleted={() => setDialog('deleted')}
      tree={<ProjectsTree {...tree} prefs={prefs} />}
      treeActions={
        <>
          <ViewOptions prefs={prefs} setPrefs={setPrefs} />
          {!scope.host && (
            <button className="icon" title="New project" aria-label="New project" onClick={newProject}>
              <FolderPlus size={15} />
            </button>
          )}
        </>
      }
    />
  );

  return (
    <ShellProvider ctx={ctx}>
      <RepoContext.Provider value={repoContext}>
        <Shell nav={<>{!workspaces.hidden && <WorkspaceRail {...workspaces} />}{nav}</>} banner={<SyncConflicts />} overlays={overlays}>
          {joinPage ? (
            <JoinPage />
          ) : tasksPage ? (
            <main className="canvas-page tasks-page" tabIndex={-1}>
              <ShellPortal slot="page">
                <h1 className="shell-head-title">My tasks</h1>
              </ShellPortal>
              <section className="tasks-page-body" aria-label="My tasks">
                <Suspense fallback={<p className="muted page-loading"><Loading /></p>}>
                  <MyTasks includes={workspaces.includes} />
                </Suspense>
              </section>
            </main>
          ) : projectRoute ? (
            openProject ? (
              <ProjectPage
                project={openProject}
                canvases={library.canvases.filter((c) => c.projectId === openProject.id)}
                onCreate={() => tree.onCreate(openProject.id)}
                me={asIn(me, openProject.id)}
                view={projectRoute.view}
                onOpenCanvas={(id, node) => navigate(canvasPath(id, node))}
              />
            ) : (
              <main className="canvas-page empty" tabIndex={-1}>
                <p className="muted">{loaded ? 'Project not found.' : <Loading />}</p>
              </main>
            )
          ) : selectedId && selected ? (
            <CanvasPage
              key={selectedId}
              entry={selected}
              me={asIn(me, selected.projectId)}
              onTitleChange={onTitleChange}
              onDelete={() => deleteCanvas(selected)}
              onDuplicate={!library.projects.some((p) => p.canCreate) ? undefined : () => setDialog({ duplicate: selected })}
              onTemplate={() => setDialog({ template: selected })}
              exportProject={!!library.projects.find((p) => p.id === selected.projectId)?.myRole}
            />
          ) : (
            <main className="canvas-page empty" tabIndex={-1}>
              {!selectedId && !scope.host && (
                <div className="empty-brand" aria-hidden>
                  <Logo size={52} />
                  <Wordmark height={26} />
                  <span>Plan, spec and track engineering projects on one live canvas</span>
                </div>
              )}
              {selectedId ? (
                <NoCanvas id={selectedId} loaded={loaded} />
              ) : scope.host ? (
                <WorkspaceHome space={scope} />
              ) : (
                <Landing onNew={canStart ? () => setDialog({ create: undefined }) : undefined} empty={loaded && !scope.canvases.length} />
              )}
            </main>
          )}
        </Shell>
        {settings && (
          <Suspense fallback={null}>
            <SettingsPage page={settingsRoute} />
          </Suspense>
        )}
        {dialog === 'deleted' && (
          <Modal title="Deleted" onClose={() => setDialog(undefined)} width={460} className="deleted-dialog">
            {trashList}
          </Modal>
        )}
        <PaletteHost
          canvases={scope.canvases}
          projects={scope.projects}
          onNewCanvas={canStart ? () => setDialog({ create: contextProject?.canCreate ? contextProject.id : undefined }) : undefined}
          onNewProject={scope.host ? undefined : newProject}
          onDialog={(d) => setDialog(d)}
        />
        <AgentsWindow
          me={me}
          projects={library.projects}
          workspaceForCanvas={workspaces.labelForCanvas}
          onOpenCanvas={(id, node) => navigate(canvasPath(id, node))}
          onTokens={() => setDialog('tokens')}
        />
        <Personal me={me} />
        <TourHost onConnect={() => navigate('/settings/ai')} />
        </RepoContext.Provider>
    </ShellProvider>
  );
}

/** ⌘K: what the palette offers besides canvases, projects and notes. */
function PaletteHost({
  onDialog,
  onNewCanvas,
  onNewProject,
  ...lists
}: {
  canvases: CanvasEntry[];
  projects: ProjectInfo[];
  onNewCanvas?(): void;
  onNewProject?(): void;
  onDialog(d: 'look' | 'help' | 'tokens' | 'deleted'): void;
}) {
  const shell = useShell();
  if (!shell.palette) return null;
  const commands: Command[] = [
    ...(onNewCanvas ? [{ id: 'new-canvas', label: 'New canvas…', icon: Plus, run: onNewCanvas }] : []),
    ...(onNewProject ? [{ id: 'new-project', label: 'New project…', icon: FolderPlus, run: onNewProject }] : []),
    { id: 'tasks', label: 'My tasks', icon: ListTodo, words: 'owned late todo', run: () => navigate('/tasks') },
    { id: 'notifications', label: 'Notifications', icon: Bell, words: 'inbox bell mentions', run: () => shell.setInbox(true) },
    { id: 'assistant', label: 'Assistant', icon: Bot, words: 'agent claude chat ask ai', run: () => shell.openAssistant(true) },
    ...(shell.tabs.length ? [{ id: 'panel', label: shell.panelOpen ? 'Close the panel' : 'Open the panel', icon: PanelRight, hint: `${modKey}.`, words: 'details comments history changes', run: () => shell.togglePanel(true) }] : []),
    { id: 'deleted', label: 'Deleted projects and canvases…', icon: Trash2, words: 'trash restore bin', run: () => onDialog('deleted') },
    { id: 'look', label: 'Personalize…', icon: PaletteIcon, words: 'theme dark light colour color size', run: () => onDialog('look') },
    { id: 'help', label: 'Help and shortcuts', icon: CircleHelp, hint: '?', words: 'keys tour', run: () => onDialog('help') },
    { id: 'claude', label: 'Connect AI…', icon: Plug, words: 'providers agent mcp claude codex chatgpt model effort sign in', run: () => navigate('/settings/ai') },
    { id: 'usage', label: 'Usage', icon: ChartNoAxesColumn, words: 'assistant cost activity tokens', run: () => navigate('/settings/usage') },
    { id: 'tokens', label: 'API tokens…', icon: KeyRound, words: 'advanced settings', run: () => navigate('/settings/advanced') },
    { id: 'settings', label: 'Settings…', icon: Settings, words: 'backups updates accounts hosts git', run: () => navigate('/settings') },
    { id: 'about', label: 'About Lanka…', icon: Info, words: 'version licence', run: () => showAbout() },
  ];
  return <Palette {...lists} commands={commands} onClose={() => shell.setPalette(false)} />;
}

/** A canvas that isn't there, or not yet: the way back when a lens led here. */
function NoCanvas({ id, loaded }: { id: string; loaded: boolean }) {
  const back = backFromMissing(id);
  return (
    <p className="muted">
      {loaded ? 'Canvas not found.' : <Loading />}{' '}
      {back && (
        <button className="btn small" onClick={back}>
          Go back
        </button>
      )}
    </p>
  );
}

/** The person's look and their tips and tour, from their own doc. */
function Personal({ me }: { me: AppUser }) {
  useEffect(() => startLookSync(me.id), [me.id]);
  useEffect(() => {
    void loadOnboarding();
  }, [me.id]);
  return null;
}
