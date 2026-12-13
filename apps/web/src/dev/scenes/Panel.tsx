// One feature panel, the same layout for each: the pill, headline and line at the top, the lockup at the right, and the
// scene on a frosted glass card, over a grainy glow of the accent and the syntax violet.

import type { ReactNode } from 'react';
import { Logo, Wordmark } from '../../ui/Logo.tsx';
import { AiScene, DiagramsScene, GitScene, LiveScene, PlanScene, editSnooze, openProviders, showPulls, trackDoneWhen } from './scenes.tsx';
import { STAGE } from './stage.ts';
import './panel.css';

export interface PanelSpec {
  name: string;
  /** The feature's name, as the banner's pills say it. */
  pill: string;
  title: string;
  line: string;
  scene: () => ReactNode;
  /** After the scene has settled: what a person would do before the picture (open a menu, pick a tab). */
  act?: () => Promise<void> | void;
}

export const PANELS: PanelSpec[] = [
  {
    name: 'live',
    pill: 'Live co-editing',
    title: 'Write the spec together, live.',
    line: 'Everyone on a canvas sees each keystroke and pointer as it happens, through your team’s own host. Comments quote the words they mean.',
    scene: LiveScene,
  },
  {
    name: 'diagrams',
    pill: 'Diagrams',
    title: 'Diagrams you write as text.',
    line: 'Flowcharts and sequence diagrams in Mermaid’s syntax, drawn with icons, owners and states.',
    scene: DiagramsScene,
    act: editSnooze,
  },
  {
    name: 'plan',
    pill: 'Milestones & Kanban',
    title: 'The spec is the plan.',
    line: 'Any note or diagram shape can carry a state, owner and dates. Milestones and the board gather them from every canvas.',
    scene: PlanScene,
    act: trackDoneWhen,
  },
  {
    name: 'git',
    pill: 'Any Git host',
    title: 'Git beside the spec.',
    line: 'Commits, pull requests and CI from GitHub, GitLab, Gitea or Forgejo, next to the items they build.',
    scene: GitScene,
    act: showPulls,
  },
  {
    name: 'ai',
    pill: 'AI assistant',
    title: 'Ask Codex to check the spec.',
    line: 'Compare a diagram with the acceptance criteria. Turn a gap into a task on the same canvas.',
    scene: AiScene,
    act: openProviders,
  },
];

export function Panel({ panel }: { panel: PanelSpec }) {
  const Scene = panel.scene;
  return (
    <div className="sc-panel">
      <div className="sc-glow" />
      <div className="sc-grain" />
      <div className="sc-words">
        <span className="sc-pill">{panel.pill}</span>
        <h1>{panel.title}</h1>
        <p>{panel.line}</p>
      </div>
      <div className="sc-lockup">
        <Logo size={35} />
        <Wordmark height={27} />
      </div>
      <div className="sc-card" />
      <div className="sc-stage" style={{ left: STAGE.x, top: STAGE.y, width: STAGE.w, height: STAGE.h }}>
        <Scene />
      </div>
    </div>
  );
}
