// The panels' scenes: the app's own components on the demo data, placed as windows on the stage (STAGE's pixels). Each
// canvas is the app's Canvas on a doc made here; the right panel is the shell's own.

import { EditorView } from '@codemirror/view';
import { useEffect, useState, type ReactNode } from 'react';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { addTextNode, addThread, ownerToken, presenceUser, projectDocName, quoteOfSource, setNodeTrack, type TrackPatch } from '@lanka/core';
import { ShellProvider, useShell } from '../../shell/context.tsx';
import { Panel as RightPanel } from '../../shell/Panel.tsx';
import { startLibrary } from '../../data/library.ts';
import { Canvas } from '../../canvas/Canvas.tsx';
import { TRACK_NODE } from '../../editor/canvas-context.ts';
import { FeatureBoard } from '../../projects/FeatureViews.tsx';
import { MilestoneCards } from '../../projects/Milestones.tsx';
import { ProjectGit } from '../../projects/ProjectGit.tsx';
import { AgentsWindow } from '../../agents/AgentsWindow.tsx';
import { setFrontChat } from '../../agents/front-chat.ts';
import { AssistantPanel } from '../../shell/AssistantPanel.tsx';
import type { PeerState } from '../../presence.ts';
import { BEA, CANVASES, CHAT, FLOW, ITEMS, MAYA, MILESTONES, PROJECT, REPO_SUMMARY, SNOOZE, SPEC, day, noteIds } from './demo.ts';
import { STAGE } from './stage.ts';
import { seedDoc } from './fake-api.ts';

const noop = () => {};
const later = async () => {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The app around a scene: the signed-in person (Maya) on the team's project, its right panel open at `tab`, `panelWidth` wide. */
function Demo({ page = 'canvas', tab, panelWidth, assistant = false, children }: { assistant?: boolean; page?: 'canvas' | 'project'; tab?: string; panelWidth?: number; children: ReactNode }) {
  useState(() => localStorage.setItem('lanka.frame', JSON.stringify({ panel: !!tab, tab: tab ?? 'tasks', assistant, size: { panel: panelWidth, ...(assistant ? { list: 195, assistantWidth: 750, assistant: 392 } : {}) } })));
  useEffect(() => startLibrary(MAYA), []);
  const canvas = page === 'canvas' ? { canvas: { id: CANVASES.frost.id, title: CANVASES.frost.title, role: 'editor' as const } } : {};
  return <ShellProvider ctx={{ me: MAYA, project: { id: PROJECT.id, name: PROJECT.name, role: 'owner', repo: REPO_SUMMARY }, page, ...canvas }}>{children}</ShellProvider>;
}

/** The shell's right panel, once the page has put a tab in it (as the shell shows it). */
function PanelSlot() {
  return useShell().tab ? <RightPanel /> : null;
}

/** A window of the app at `x`,`y` on the stage, `w` by `h`; `zoom` scales the scene contents. */
function Win({ x, y, w, h, zoom, className, children }: { x: number; y: number; w: number; h: number; zoom?: number; className?: string; children: ReactNode }) {
  return (
    <div className={`sc-window ${className ?? ''}`} style={{ left: x, top: y, width: w, height: h }}>
      {zoom ? <div className="sc-zoom" style={{ zoom }}>{children}</div> : children}
    </div>
  );
}

/** A note on a scene's canvas: where (flow px), how wide, its title and Markdown, and its tracked facts. */
interface DemoNote {
  name: string;
  x: number;
  y: number;
  w: number;
  title?: string;
  body: string;
  track?: TrackPatch;
}

/** The canvas, as the app draws it, on a doc made here: its notes, the view at `view`, and the others' pointers. */
function DemoCanvas({ notes, view, peers }: { notes: DemoNote[]; view: { x: number; y: number; zoom: number }; peers?: PeerState[] }) {
  const c = CANVASES.frost;
  const [made] = useState(() => {
    const doc = new Y.Doc();
    for (const n of notes) {
      const id = addTextNode(doc, n.x, n.y, n.body, n.title, n.w);
      noteIds.set(n.name, id);
      if (n.track) setNodeTrack(doc, [id], n.track);
    }
    localStorage.setItem(`lanka.viewport.${c.id}`, JSON.stringify(view));
    return { doc, awareness: new Awareness(doc) };
  });
  return <Canvas canvasId={c.id} doc={made.doc} awareness={made.awareness} me={MAYA} title={c.title} canManage peers={peers ?? []} />;
}

const noteEl = (name: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${noteIds.get(name)}"]`);

// --- Live co-editing ---

const TYPED = '- [ ] Alerts in the grower’s language';
const QUOTED = 'Quiet hours, set per grower';

export function LiveScene() {
  useState(() =>
    // The project as the team's host has it: the canvas, and Bea's comment quoting the words it means
    seedDoc(projectDocName(PROJECT.id), (doc) => {
      const spec = noteIds.get('spec')!;
      doc.getMap('canvases').set(CANVASES.frost.id, { title: CANVASES.frost.title, folder: CANVASES.frost.folder, createdBy: MAYA.id, createdAt: CANVASES.frost.createdAt });
      const body = `${SPEC}\n${TYPED}`;
      const at = body.indexOf(QUOTED);
      const quote = quoteOfSource(body, at, at + QUOTED.length, 0);
      addThread(doc, { canvasId: CANVASES.frost.id, nodeId: spec, by: BEA.id, name: BEA.name, text: 'Should quiet hours follow the phone’s own Do Not Disturb?', ...(quote ? { quote } : {}) });
    }),
  );
  const bea: PeerState = { clientId: 2, user: presenceUser(BEA), pointer: { x: 258, y: 238 } };
  return (
    <Demo tab="comments" panelWidth={428}>
      <Win x={0} y={0} w={740} h={STAGE.h}>
        <DemoCanvas view={{ x: 82, y: 88, zoom: 1.1 }} peers={[bea]} notes={[{ name: 'spec', x: 0, y: 0, w: 470, body: `${SPEC}\n${TYPED}`, track: { state: 'in-progress', owner: ownerToken(MAYA), start: day(-6), due: day(8) } }]} />
      </Win>
      <Win x={760} y={0} w={430} h={STAGE.h}>
        <PanelSlot />
      </Win>
    </Demo>
  );
}

// --- Diagrams ---

export function DiagramsScene() {
  return (
    <Demo>
      <Win x={0} y={0} w={STAGE.w} h={STAGE.h}>
        <DemoCanvas
          view={{ x: 28, y: 76, zoom: 1 }}
          notes={[
            { name: 'flow', x: 0, y: 0, w: 640, body: `## Alert flow\n${FLOW}` },
            { name: 'snooze', x: 680, y: 0, w: 440, body: `## Snooze\n${SNOOZE}` },
          ]}
        />
      </Win>
    </Demo>
  );
}

/** The sequence note opens for editing, as a click on it does, its caret in the diagram. */
export async function editSnooze() {
  const line = noteEl('snooze')?.querySelector<HTMLElement>('.cm-line');
  if (!line) return;
  const r = line.getBoundingClientRect();
  line.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.top + r.height / 2, button: 0, detail: 1 }));
  await sleep(800);
  // The caret in the diagram, as arrow keys would put it: its text shows for editing
  const view = EditorView.findFromDOM(noteEl('snooze')!.querySelector<HTMLElement>('.cm-editor')!);
  if (!view) return;
  const firstMessage = view.state.doc.toString().indexOf('App->>Cloud');
  if (firstMessage < 0) return;
  view.dispatch({ selection: { anchor: view.state.doc.lineAt(firstMessage).to } });
  view.focus();
  await sleep(800);
}

// --- Milestones & Kanban ---

const DONE_WHEN = '- [x] −1 °C forecast sends one alert, 3 hours ahead\n- [x] Snooze silences it until 06:00\n- [ ] 10,000 stations checked in 5 minutes';

export function PlanScene() {
  return (
    <Demo>
      <Win x={0} y={0} w={400} h={STAGE.h}>
        <DemoCanvas
          view={{ x: 72, y: 76, zoom: 1 }}
          notes={[
            {
              name: 'done-when',
              x: 0,
              y: 0,
              w: 300,
              title: 'Done when',
              body: DONE_WHEN,
              track: { state: 'planned', owner: ownerToken(MAYA), start: day(1), due: day(6) },
            },
          ]}
        />
      </Win>
      <Win x={420} y={0} w={770} h={STAGE.h} zoom={0.8}>
        <div className="sc-board">
          <MilestoneCards milestones={MILESTONES} onPick={noop} />
          <FeatureBoard items={ITEMS} onOpen={noop} onMove={later} />
        </div>
      </Win>
    </Demo>
  );
}

export const trackDoneWhen = () => void window.dispatchEvent(new CustomEvent(TRACK_NODE, { detail: noteIds.get('done-when') }));

// --- Git ---

export function GitScene() {
  return (
    <Demo page="project">
      <Win x={0} y={0} w={770} h={STAGE.h} zoom={0.85} className="sc-git">
        <ProjectGit projectId={PROJECT.id} projectName={PROJECT.name} canManage />
      </Win>
      <Win x={790} y={0} w={400} h={STAGE.h}>
        <DemoCanvas
          view={{ x: 70, y: 76, zoom: 1 }}
          notes={[
            {
              name: 'push',
              x: 0,
              y: 0,
              w: 310,
              title: 'Push alert',
              body: 'The alert reaches the grower’s phone within 30 s of the forecast check, once per farm.',
              track: { state: 'in-progress', owner: ownerToken(MAYA), due: day(5), priority: 'high', milestones: ['Firmware 2.4'] },
            },
            {
              name: 'snooze-task',
              x: 0,
              y: 190,
              w: 310,
              title: 'Snooze until 06:00',
              body: 'One tap on the alert silences the farm until 06:00.',
              track: { state: 'in-progress', owner: ownerToken(BEA), due: day(4), milestones: ['Firmware 2.4'] },
            },
          ]}
        />
      </Win>
    </Demo>
  );
}

export async function showPulls() {
  [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith('Pull requests'))?.click();
  await sleep(300);
}

// --- AI assistant ---

export function AiScene() {
  useState(() => setFrontChat(CHAT.id));
  return (
    <Demo assistant>
      <Win x={0} y={0} w={STAGE.w} h={STAGE.h}>
        <DemoCanvas
          view={{ x: 76, y: 61, zoom: 0.84 }}
          notes={[
            { name: 'field', x: 0, y: 0, w: 372, title: 'Field test', body: '![cover: Weather station above the valley](/frost-valley.svg)\n\nClear #368778 · Frost #B65745' },
            { name: 'done-when', x: 0, y: 252, w: 372, title: 'Done when', body: DONE_WHEN },
          ]}
        />
        <div style={{ position: 'absolute', inset: '0 0 0 393px' }}>
          <AssistantPanel />
          <AgentsWindow me={MAYA} onOpenCanvas={noop} onTokens={noop} />
        </div>
      </Win>
    </Demo>
  );
}
