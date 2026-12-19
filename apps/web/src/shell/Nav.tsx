// The left sidebar: navigation, a scrollable project tree, Deleted and the fixed sidebar actions.

import type { ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Bell, Bot, ChevronsRight, House, ListTodo, PanelLeftClose, PanelLeftOpen, Search, Trash2 } from 'lucide-react';
import type { ProjectInfo } from '@lanka/core';
import { navigate, useHistoryButtons, usePathname } from '../router.ts';
import { Logo, Wordmark } from '../ui/Logo.tsx';
import { ResizeHandle } from '../ui/ResizeHandle.tsx';
import { usePopover } from '../ui/usePopover.ts';
import { MarkAllRead, NotificationsList, type Notifications } from '../notifications/Bell.tsx';
import { AppMenu, type MenuActions } from './AppMenu.tsx';
import { BadgeMark, badgeStat, badgeText } from './BadgeMark.tsx';
import { useShell } from './context.tsx';
import { SIZES } from './frame.ts';
import { modKey } from './PageHead.tsx';
import { useOnboarding, useTourMenu } from './onboarding.ts';
import type { Badge } from './types.ts';

export interface NavProps extends MenuActions {
  workspace?: string;
  members?: ReactNode;
  showWorkspaces?(): void;
  notes: Notifications;
  projects: ProjectInfo[];
  /** Late tasks and what waits for you. */
  tasksBadge: Badge;
  /** The project tree, with its own header actions (`treeActions`). */
  tree: ReactNode;
  treeActions?: ReactNode;
  onDeleted(): void;
}

function HistoryButtons() {
  const { back, forward } = useHistoryButtons();
  return (
    <div className="nav-history">
      <button className="icon" title="Go back" disabled={!back} onClick={() => history.back()}><ArrowLeft size={15} aria-hidden /></button>
      <button className="icon" title="Go forward" disabled={!forward} onClick={() => history.forward()}><ArrowRight size={15} aria-hidden /></button>
    </div>
  );
}

export function Nav(p: NavProps) {
  const shell = useShell();
  const path = usePathname();
  const agents = shell.assistantBadge;
  const onAgents = shell.assistantOpen;
  const touring = typeof useOnboarding()?.tour === 'object';
  const rail = !touring && shell.frame.collapsed;
  const toggle = rail ? 'Expand sidebar' : 'Collapse sidebar';
  const titlebar = document.documentElement.hasAttribute('data-titlebar');
  const SidebarIcon = rail ? PanelLeftOpen : PanelLeftClose;
  const mark = p.workspace ? (
    <button className="nav-mark ws-title" title={p.workspace + ' workspace home'} aria-label={p.workspace + ' workspace home'} onClick={() => navigate('/')}>
      <House size={16} aria-hidden />
      <span className="nav-site">{p.workspace}</span>
    </button>
  ) : (
    <div className="nav-mark">
      <Logo size={20} />
      <span className="nav-site"><Wordmark height={18} /></span>
    </div>
  );
  return (
    <div className={`shell-side shell-left${rail ? ' is-rail' : ''}`} style={rail ? undefined : { width: shell.frame.size.sidebar }}>
      <div className="nav" role="navigation" aria-label="Sidebar">
        <div className={titlebar ? 'nav-top mac-bar' : 'nav-top'}>
          {p.showWorkspaces && (
            <button type="button" className="icon" title="Show workspaces" aria-label="Show workspaces" aria-expanded="false" onClick={p.showWorkspaces}>
              <ChevronsRight size={16} aria-hidden />
            </button>
          )}
          {!titlebar && (rail || p.workspace ? mark : <div className="nav-brand-tools">{mark}<HistoryButtons /></div>)}
          {!touring && (
            <button type="button" className="icon" title={toggle} aria-label={toggle} aria-expanded={!rail} onClick={shell.toggleSidebar}>
              <SidebarIcon size={16} aria-hidden />
            </button>
          )}
          {titlebar && <>{mark}<HistoryButtons /></>}
          <Inbox notes={p.notes} projects={p.projects} />
        </div>
        <div className="nav-rows">
          <button className="nav-row" data-tour="search" aria-label="Search" title={`Search ${p.projects.length} ${p.projects.length === 1 ? 'project' : 'projects'} (${modKey}K)`} onClick={() => shell.setPalette(true)}>
            <Search size={15} className="nav-icon" /> <span className="nav-label">Search</span>
            <kbd className="nav-kbd">{modKey}K</kbd>
          </button>
          <a
            className={`nav-row ${path === '/tasks' ? 'is-on' : ''}`}
            href="/tasks"
            data-tour="tasks"
            title={`${rail ? 'My tasks · ' : ''}${badgeStat(p.tasksBadge, 'late or waiting for you', 'Nothing late or waiting for you')}`}
            aria-current={path === '/tasks' ? 'page' : undefined}
            aria-label={`My tasks${badgeText(p.tasksBadge, 'late or waiting for you')}`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              navigate('/tasks');
            }}
          >
            <ListTodo size={15} className="nav-icon" /> <span className="nav-label">My tasks</span>
            <BadgeMark badge={p.tasksBadge} />
          </a>
          <button
            className={`nav-row ${onAgents ? 'is-on' : ''}`}
            data-tour="assistant"
            title={`${rail ? 'Assistant · ' : ''}${badgeStat(agents, 'new answers', 'No new answers')} (${modKey}J)`}
            aria-pressed={onAgents}
            aria-label={`Assistant${badgeText(agents, 'new answers')}`}
            onClick={() => (onAgents ? shell.closeAssistant() : shell.openAssistant(true))}
          >
            <Bot size={15} className="nav-icon" /> <span className="nav-label">Assistant</span>
            <BadgeMark badge={agents} />
          </button>
          {p.members}
        </div>
        <section className="nav-projects" aria-label="Projects" data-tour="projects">
          <div className="nav-head">
            <h2 className="nav-title">Projects</h2>
            {p.treeActions}
          </div>
          {p.tree}
        </section>
        <div className="nav-foot">
          <button className="nav-row is-quiet" data-tour="deleted" aria-label="Deleted" onClick={p.onDeleted} title="Deleted projects and canvases, kept for 30 days">
            <Trash2 size={14} className="nav-icon" /> <span className="nav-label">Deleted</span>
          </button>
          <AppMenu {...p} />
        </div>
      </div>
      {!rail && <ResizeHandle edge="right" width={shell.frame.size.sidebar} {...SIZES.sidebar} onWidth={(w) => shell.setSize('sidebar', w)} />}
    </div>
  );
}

/** The bell: what you were told, in a popover. */
function Inbox({ notes, projects }: { notes: Notifications; projects: ProjectInfo[] }) {
  const { inbox: own, setInbox } = useShell();
  const box = usePopover(own, setInbox);
  const held = useTourMenu() === 'inbox';
  const inbox = own || held;
  return (
    <div className="nav-inbox" ref={box}>
      <button
        className={`icon nav-bell ${inbox ? 'is-on' : ''}`}
        data-tour="notifications"
        aria-label={`Notifications${badgeText(notes.unread)}`}
        title={`Notifications: ${badgeStat(notes.unread, 'unread', 'none unread').toLowerCase()}`}
        aria-expanded={inbox}
        aria-haspopup="dialog"
        onClick={() => setInbox(!inbox)}
      >
        <Bell size={16} />
        <BadgeMark badge={notes.unread} />
      </button>
      {inbox && (
        <section className="popover inbox" aria-label="Notifications" data-tour-menu="inbox">
          <header className="inbox-head">
            <h2>Notifications</h2>
            <MarkAllRead notes={notes} />
          </header>
          {/* Picking one goes where it points: the bell closes */}
          <div className="inbox-body" onClick={(e) => (e.target as Element).closest('.bell-list button') && setInbox(false)}>
            <NotificationsList notes={notes} projects={projects} />
          </div>
        </section>
      )}
    </div>
  );
}
