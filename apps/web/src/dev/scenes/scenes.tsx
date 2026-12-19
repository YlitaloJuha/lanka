// The panels' scenes: the app's own components on the demo data, placed as windows on the stage (STAGE's pixels). Each
// canvas is the app's Canvas on a doc made here; the right panel is the shell's own.

import { EditorView } from '@codemirror/view';
import { useEffect, useState, type ReactNode } from 'react';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { addTextNode, addThread, ownerToken, presenceUser, projectDocName, quoteOfSource, setNodeTrack, type TrackPatch } from '@lanka/core';
import { Nav } from '../../shell/Nav.tsx';
import { Shell } from '../../shell/Shell.tsx';
import { ProjectsTree, useSidebarPrefs, ViewOptions } from '../../projects/Sidebar.tsx';
import { ShellPortal, ShellProvider, useShell } from '../../shell/context.tsx';
import { Panel as RightPanel } from '../../shell/Panel.tsx';
import { startLibrary } from '../../data/library.ts';
import { Canvas } from '../../canvas/Canvas.tsx';
import { TRACK_NODE } from '../../editor/canvas-context.ts';
import { FeatureBoard } from '../../projects/FeatureViews.tsx';
import { MilestoneCards } from '../../projects/Milestones.tsx';
import { ProjectPage } from '../../projects/ProjectPage.tsx';
import { SuggestionReview } from '../../agents/SuggestionReview.tsx';
import { ProjectGit } from '../../projects/ProjectGit.tsx';
import { AgentsWindow } from '../../agents/AgentsWindow.tsx';
import { setFrontChat } from '../../agents/front-chat.ts';
import { AssistantPanel } from '../../shell/AssistantPanel.tsx';
import type { PeerState } from '../../presence.ts';
import { BEA, CANVASES, CHAT, FLOW, ITEMS, MAYA, MILESTONES, PROJECT, REPO_SUMMARY, RETURN, REVIEW, SPEC, day, noteIds } from './demo.ts';
import { STAGE } from './stage.ts';
import { seedDoc } from './fake-api.ts';

const noop = () => {};
const later = async () => {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The app around a scene: the signed-in person (Maya) on the team's project, its right panel open at `tab`, `panelWidth` wide. */
function Demo({ page = 'canvas', tab, panelWidth, assistant = false, children }: { assistant?: boolean; page?: 'canvas' | 'project'; tab?: string; panelWidth?: number; children: ReactNode }) {
  useState(() => localStorage.setItem('lanka.frame', JSON.stringify({ panel: !!tab, tab: tab ?? 'tasks', assistant, size: { panel: panelWidth, ...(assistant ? { list: 195, assistantWidth: 750, assistant: 392 } : {}) } })));
  useEffect(() => startLibrary(MAYA), []);
  const canvas = page === 'canvas' ? { canvas: { id: CANVASES.returns.id, title: CANVASES.returns.title, role: 'editor' as const } } : {};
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
  const c = CANVASES.returns;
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

const TYPED = '- [ ] Test with the phone offline';
const QUOTED = 'Stop billing when the lock clicks';

export function LiveScene() {
  useState(() =>
    // The project as the team's host has it: the canvas, and Bea's comment quoting the words it means
    seedDoc(projectDocName(PROJECT.id), (doc) => {
      const spec = noteIds.get('spec')!;
      doc.getMap('canvases').set(CANVASES.returns.id, { title: CANVASES.returns.title, folder: CANVASES.returns.folder, createdBy: MAYA.id, createdAt: CANVASES.returns.createdAt });
      const body = `${SPEC}\n${TYPED}`;
      const at = body.indexOf(QUOTED);
      const quote = quoteOfSource(body, at, at + QUOTED.length, 0);
      addThread(doc, { canvasId: CANVASES.returns.id, nodeId: spec, by: BEA.id, name: BEA.name, text: 'What if the dock locks but the rider’s phone is offline?', ...(quote ? { quote } : {}) });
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

const PILOT = '![cover: An orange city bike on the riverside path](/riverfront.svg)\n\nConnect the station, the university and the riverfront with **100 e-bikes** at **10 stops**.';
const LIGHTS = 'Ready #20B486 · In use #4388ED\n\nCheck #F2AE42 · Offline #E76953';
const RIDES = '- [x] Fit the first docking rail\n- [x] Test the lock sensor\n- [ ] Check the green light on return\n- [ ] Match the fare to the ride time';

function BikeShareNav({ overview = false }: { overview?: boolean }) {
  const [prefs, setPrefs] = useSidebarPrefs();
  const tree = (
    <ProjectsTree me={MAYA} projects={[PROJECT]} canvases={Object.values(CANVASES)} selectedId={overview ? undefined : CANVASES.returns.id} projectView={overview ? { id: PROJECT.id, view: 'features' } : undefined} prefs={prefs} issues={[]}
      onProjectView={noop} onSelect={noop} onCreate={noop} onNewProject={noop} onProject={noop} onRename={noop} onDelete={noop} onIssue={noop} />
  );
  return (
    <Nav me={MAYA} projects={[PROJECT]} notes={{ unread: 0, items: [], pick: noop, readAll: noop }} tasksBadge={0} tree={tree}
      treeActions={<ViewOptions prefs={prefs} setPrefs={setPrefs} />} onPersonalize={noop} onHelp={noop} onDeleted={noop} />
  );
}

export function BikeShareOverview() {
  useState(() => seedDoc(projectDocName(PROJECT.id), (doc) => {
    MILESTONES.forEach((m, order) => doc.getMap('milestones').set(m.id, { ...m, order }));
  }));
  return (
    <Demo page="project">
      <Shell nav={<BikeShareNav overview />}>
        <ProjectPage project={PROJECT} canvases={Object.values(CANVASES)} me={MAYA} view="features" onCreate={noop} onOpenCanvas={noop} />
      </Shell>
    </Demo>
  );
}

export function BikeShareCanvas({ review = false }: { review?: boolean }) {
  const bea: PeerState = { clientId: 2, user: presenceUser(BEA), pointer: { x: 846, y: 170 } };
  return (
    <Demo>
      <Shell nav={<BikeShareNav />}>
        <main className="canvas-page">
          <ShellPortal slot="page"><span className="shell-head-title">{CANVASES.returns.title}</span></ShellPortal>
          <DemoCanvas
            view={{ x: 72, y: 76, zoom: 1 }}
            peers={[bea]}
            notes={[
              { name: 'pilot', x: 0, y: 0, w: 320, title: 'Riverside pilot', body: PILOT, track: { state: 'in-progress' } },
              { name: 'lights', x: 0, y: 272, w: 320, title: 'Dock lights', body: LIGHTS },
              { name: 'test', x: 0, y: 422, w: 320, title: 'Pilot rides', body: RIDES, track: { state: 'planned', owner: ownerToken(BEA) } },
              { name: 'flow', x: 350, y: 0, w: 685, title: 'From pick-up to drop-off', body: FLOW },
              { name: 'stops', x: 350, y: 219, w: 315, title: 'First 10 stations', body: '| Area | Stops | Bikes |\n| --- | --- | --- |\n| Rail station | 3 | 36 |\n| University | 4 | 40 |\n| Riverfront | 3 | 24 |' },
              { name: 'billing', x: 350, y: 449, w: 315, title: 'End trip', body: 'Stop the meter when the **dock locks**, even if the rider’s phone is offline.', track: { state: 'in-progress', owner: ownerToken(MAYA) } },
              { name: 'return', x: 695, y: 219, w: 340, title: 'Returning a bike', body: RETURN },
            ]}
          />
          {review && <SuggestionReview chatId={CHAT.id} messageId="m2" draft={REVIEW} waiting={false} reload={noop} onOpenCanvas={noop} />}
        </main>
      </Shell>
    </Demo>
  );
}

export function ArchitectureScene() {
  const bea: PeerState = { clientId: 2, user: presenceUser(BEA), pointer: { x: 924, y: 238 } };
  return (
    <Demo>
      <Win x={0} y={0} w={STAGE.w} h={STAGE.h}>
        <DemoCanvas
          view={{ x: 73, y: 68, zoom: 1 }}
          peers={[bea]}
          notes={[
            { name: 'pilot', x: 0, y: 0, w: 320, title: 'City bike share', body: PILOT, track: { state: 'in-progress' } },
            { name: 'lights', x: 0, y: 258, w: 320, title: 'Dock lights', body: LIGHTS },
            { name: 'flow', x: 346, y: 0, w: 700, title: 'From pick-up to drop-off', body: FLOW },
            { name: 'billing', x: 346, y: 195, w: 314, title: 'End trip', body: 'Stop the meter as soon as the dock locks, even if the rider’s phone is offline.',
              track: { state: 'in-progress', owner: ownerToken(MAYA), priority: 'high', due: day(5) } },
            { name: 'pilot-rides', x: 685, y: 195, w: 361, title: 'Pilot rides', body: RIDES, track: { state: 'planned', owner: ownerToken(BEA), due: day(9) } },
          ]}
        />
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
            { name: 'flow', x: 0, y: 0, w: 640, body: `## From pick-up to drop-off\n${FLOW}` },
            { name: 'return', x: 680, y: 0, w: 440, body: `## Returning a bike\n${RETURN}` },
          ]}
        />
      </Win>
    </Demo>
  );
}

/** The sequence note opens for editing, as a click on it does, its caret in the diagram. */
export async function editReturn() {
  const line = noteEl('return')?.querySelector<HTMLElement>('.cm-line');
  if (!line) return;
  const r = line.getBoundingClientRect();
  line.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.top + r.height / 2, button: 0, detail: 1 }));
  await sleep(800);
  // The caret in the diagram, as arrow keys would put it: its text shows for editing
  const view = EditorView.findFromDOM(noteEl('return')!.querySelector<HTMLElement>('.cm-editor')!);
  if (!view) return;
  const firstMessage = view.state.doc.toString().indexOf('Dock->>Service');
  if (firstMessage < 0) return;
  view.dispatch({ selection: { anchor: view.state.doc.lineAt(firstMessage).to } });
  view.focus();
  await sleep(800);
}

// --- Milestones & Kanban ---

const DONE_WHEN = '- [x] The dock locks the bike\n- [x] The green light comes on\n- [ ] The receipt shows the right fare';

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
              name: 'billing',
              x: 0,
              y: 0,
              w: 310,
              title: 'End trip',
              body: 'Use the time the dock locked the bike to calculate the final fare.',
              track: { state: 'in-progress', owner: ownerToken(MAYA), due: day(5), priority: 'high', milestones: ['First 10 stations'] },
            },
            {
              name: 'receipt-task',
              x: 0,
              y: 190,
              w: 310,
              title: 'Show the return receipt',
              body: 'Show the ride time, return station and final fare.',
              track: { state: 'in-progress', owner: ownerToken(BEA), due: day(4), milestones: ['First 10 stations'] },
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
            { name: 'checks', x: 0, y: 0, w: 372, title: 'Pilot rides', body: '## First 10 stations\n\n| Check | Result |\n| --- | --- |\n| Bike unlocks | Passed |\n| Dock locks | Passed |\n| Receipt | Pending |' },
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
