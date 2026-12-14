// The interface tour: its stops in order, and what an agent can do,
// which the tour tells people and the agent guide tells agents (readme.ts `CAN_DO`), from one list.

import type { TipId } from './onboarding.ts';

/** What an agent can do for its person: `tour` for people, `guide` for agents. */
export const AGENT_ABILITIES: readonly { tour: string; guide: string }[] = [
  {
    tour: 'write and redraw notes and diagrams, and lay them out',
    guide: '**Write and change canvases:** start them blank, from a template or as a copy; notes in Markdown with flowcharts (with icons), tables, math and `@variables`, and pages; lay them out by the canvas’s rules.',
  },
  {
    tour: 'assign tasks and set due dates',
    guide: '**Make tasks and give them to people:** a task is a note or a diagram shape with a state. Set its owner (anyone who can open the canvas) and due date; the owner is told and finds it in their My tasks. Give it a priority and an estimate, break big work into child items under a parent, say what blocks what, and put work in a milestone. Not-planned items are proposals the team votes on.',
  },
  {
    tour: 'answer and resolve comments',
    guide: '**Work with your team:** read your notifications, answer and resolve comments, share the canvases you make, and edit shared notes without undoing anyone’s work.',
  },
  {
    tour: 'tell you what changed, what’s late and what nobody owns',
    guide: '**Follow the work:** what changed since a time, late, stale and unassigned items, comments (answer them), a project’s Git board, and code drifting from its spec.',
  },
  {
    tour: 'update a spec as the code changes',
    guide: '**Keep specs current while coding:** find the project and the task from the repo and branch, set it in progress, update the diagram, and mark it done.',
  },
  {
    tour: 'report on projects you choose to watch',
    guide: '**Answer your person:** their chats and asks from Lanka (with pictures), and, when they let you watch projects, short reports on what needs them.',
  },
];

export interface TourStop {
  id: string;
  /** `data-tour` marks to outline; the first places the card. */
  targets: string[];
  /** The right panel's tab it opens at this stop (the panel is outlined too). */
  panel?: 'tasks' | 'changes' | 'comments';
  /** The floating Assistant opens at this stop. */
  assistant?: true;
  title: string;
  text: string;
  /** Only on a canvas (its panel tabs are the canvas's). */
  canvas?: true;
  /** The card's own controls: Connect AI or Open Settings. */
  action?: 'ai' | 'hosting';
  /** The card lists what an agent can do. */
  abilities?: true;
  /** The menu it opens (outlined with its button), and the item in it to point at. */
  menu?: 'lanka' | 'inbox';
  menuItem?: string;
}

export const TOUR_STOPS: readonly TourStop[] = [
  { id: 'canvas', targets: ['page'], canvas: true, title: 'Your canvas', text: 'Double-click empty space to write. A checklist shows progress as you tick boxes. Try #368778 for a colour swatch, or put a picture first and choose Use image as cover.' },
  { id: 'projects', targets: ['projects'], title: 'Projects', text: 'Pick a canvas in the sidebar. Open the project’s Overview to see tasks on a board or timeline. Use Reviews for decisions and Git for linked repositories.' },
  { id: 'search', targets: ['search'], title: 'Search and actions', text: 'Use ⌘K to jump to a note, canvas or project. You can also create a canvas or open Help from here.' },
  { id: 'tasks', targets: ['tasks'], title: 'My tasks', text: 'See tasks assigned to you across projects, ordered by due date. Open one to see it on the canvas or tick it off here.' },
  { id: 'panel', targets: ['panel'], panel: 'tasks', canvas: true, title: 'The panel', text: 'Press ⌘. for Tasks, Changes and Comments. Select a note to see its Details and History. In Details you can assign an owner, set dates or mark a blocker.' },
  { id: 'agents', targets: ['assistant'], assistant: true, title: 'The Assistant', text: 'Press ⌘J to chat with Claude Code or Codex CLI. Suggest edits lets you review changes privately. Press Shift+Tab in chat for a direct edit on the next message. Your assistant can', abilities: true, action: 'ai' },
  { id: 'notifications', targets: ['notifications'], menu: 'inbox', title: 'Notifications', text: 'Check the bell for mentions, replies, assignments and answers from your assistant.' },
  { id: 'view', targets: ['view', 'status', 'read'], canvas: true, title: 'Canvas view', text: 'Click the percentage to fit the canvas. Choose Read to step through notes, then Exit reading or Esc to return. Status shows blockers and acceptance checks.' },
  { id: 'menus', targets: ['lanka-menu'], menu: 'lanka', title: 'The Lanka menu', text: 'In Personalize, try a theme or change Background texture. Choose Connect AI to set up an assistant. Help includes shortcuts and this tour.' },
  { id: 'hosting', targets: ['lanka-menu'], menu: 'lanka', menuItem: 'hosting', action: 'hosting', title: 'Settings', text: 'Manage team hosts, backups and Git in Settings. Open Advanced for API tokens.' },
];

export const TOUR_END = { title: 'That’s it', text: 'Try selecting a note and pressing F to read it. You can replay this tour from Help → Take the tour.' };

/** Tips the tour makes needless: seen once it showed their part. */
export const TOUR_TIPS: Readonly<Partial<Record<string, readonly TipId[]>>> = { canvas: ['canvas'], panel: ['features', 'changes', 'comments'], agents: ['agents'] };

/** Where someone is with the tour: at a stop, finished, ended early, or put off ("Later"). None: never offered. */
export type TourState = { at: number } | 'done' | 'ended' | 'later';
export const isTourState = (v: unknown): v is TourState =>
  v === 'done' || v === 'ended' || v === 'later' || (!!v && typeof v === 'object' && Number.isInteger((v as { at?: unknown }).at) && (v as { at: number }).at >= 0 && (v as { at: number }).at < 50);
