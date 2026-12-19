// One feature panel, the same layout for each: the pill, headline and line at the top, the lockup at the right, and the
// scene on a frosted glass card, over a glow of the accent and the syntax violet.

import type { ReactNode } from 'react';
import { Logo, Wordmark } from '../../ui/Logo.tsx';
import { AiScene, ArchitectureScene, DiagramsScene, GitScene, LiveScene, PlanScene, editReturn, showPulls, trackDoneWhen } from './scenes.tsx';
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
    name: 'architecture',
    pill: 'Live with your team',
    title: 'From the big picture to individual tasks.',
    line: 'Map out the project together. Work through the details, then turn each step into a task and assign it to a teammate.',
    scene: ArchitectureScene,
  },
  {
    name: 'live',
    pill: 'Live co-editing',
    title: 'Write the spec together, live.',
    line: 'Follow a teammate’s cursor as they type. Quote the exact words you want to discuss in a comment.',
    scene: LiveScene,
  },
  {
    name: 'diagrams',
    pill: 'Diagrams',
    title: 'Diagrams you write as text.',
    line: 'Write flowcharts and sequence diagrams in Mermaid. Give a step an icon, an owner and a status.',
    scene: DiagramsScene,
    act: editReturn,
  },
  {
    name: 'plan',
    pill: 'Milestones & Kanban',
    title: 'The spec is the plan.',
    line: 'Assign a note or diagram shape and set a due date. Track the same item on your Kanban board and in milestones.',
    scene: PlanScene,
    act: trackDoneWhen,
  },
  {
    name: 'git',
    pill: 'Any Git host',
    title: 'Git beside the spec.',
    line: 'See pull requests and CI results beside the notes they implement. Connect GitHub, GitLab, Gitea or Forgejo.',
    scene: GitScene,
    act: showPulls,
  },
  {
    name: 'ai',
    pill: 'AI assistant',
    title: 'Check the flow before you edit.',
    line: 'Ask Codex CLI to draw the return process while Claude Code checks what happens when the rider’s phone is offline.',
    scene: AiScene,
  },
];

export function Panel({ panel }: { panel: PanelSpec }) {
  const Scene = panel.scene;
  return (
    <div className="sc-panel">
      <div className="sc-glow" />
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
