// The page's header, at the top of its island: the project, then what the page puts there (its crumbs, title, tabs);
// on the right the page's chips (state, what changed), its actions and the panel's button.

import { ChevronRight, PanelRight } from 'lucide-react';
import { projectPath, navigate } from '../router.ts';
import { useShell } from './context.tsx';
import { BadgeMark } from './BadgeMark.tsx';

const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modKey = mac ? '⌘' : 'Ctrl+';

export function PageHead() {
  const shell = useShell();
  const { project } = shell.ctx;
  const closedBadge = !shell.panelOpen && shell.tabs.some((t) => shell.badges[t] !== undefined && shell.badges[t] !== 0) ? 'dot' : undefined;
  const inside = shell.tabs
    .map((t) => shell.hints[t])
    .filter(Boolean)
    .join('; ');
  return (
    <header className="shell-head">
      <nav className="shell-crumbs" aria-label="Breadcrumbs">
        {project && (
          <>
            <a
              className="crumb"
              href={projectPath(project.id, 'features')}
              title={`${project.name}: its overview`}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                navigate(projectPath(project.id, 'features'));
              }}
            >
              {project.name}
            </a>
            <ChevronRight size={14} className="crumb-sep" aria-hidden />
          </>
        )}
        <div className="shell-head-slot" ref={shell.slotRef('page')} />
      </nav>
      <div className="shell-head-chips" ref={shell.slotRef('chips')} />
      <div className="shell-head-actions" ref={shell.slotRef('actions')} />
      {shell.tabs.length > 0 && (
        <button
          className={`icon shell-head-panel ${shell.panelOpen ? 'is-on' : ''}`}
          data-tour="panel"
          aria-pressed={shell.panelOpen}
          aria-label="Panel"
          title={`${shell.panelOpen ? 'Close' : 'Open'} the panel (${modKey}.)${inside ? `: ${inside}` : ''}`}
          onClick={() => shell.togglePanel()}
        >
          <PanelRight size={16} />
          <BadgeMark badge={closedBadge} />
        </button>
      )}
    </header>
  );
}
