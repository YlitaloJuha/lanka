// Help (? or the sidebar): the tour, keyboard shortcuts and how to write notes.

import { useState } from 'react';
import { Compass } from 'lucide-react';
import { Modal } from '../ui/Modal.tsx';
import { resetTips, startTour } from './onboarding.ts';
import { announce } from '../ui/announce.ts';

const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const mod = mac ? '⌘' : 'Ctrl+';
const alt = mac ? '⌥' : 'Alt+';
const shift = mac ? '⇧' : 'Shift+';

const SHORTCUTS: [string, [string, string][]][] = [
  [
    'Anywhere',
    [
      [`${mod}K`, 'Go to any canvas, project or note, or run an action: new canvas, Personalize, Deleted… (in a note, with words selected: link them)'],
      [`${mod}.`, 'Open or close the panel on the right'],
      ['?', 'This help'],
    ],
  ],
  [
    'Sidebar and panel',
    [
      ['Sidebar', 'Search, My tasks, Assistant, your projects and Deleted. At the bottom, open Settings, Connect AI or Help. Find Usage under Assistant in Settings. Choose your initials for Profile.'],
      ['Profile', 'Open Accounts, change the theme, choose Personalize or see About Lanka.'],
      ['Settings', 'Press / to search, ↑ or ↓ to move between pages, and Enter to open one. Esc clears the search or closes Settings.'],
      ['Panel', 'Nothing selected: the canvas’s Tasks, Changes (Recently deleted in its ⋯) and Comments. A note selected: its Details (state, assignee, dates, labels, milestone), Comments and History'],
      ['Assistant', `Choose AI chat on the canvas or press ${mod}J. Use − to collapse it. Drag the title to move it, the top or right edge to resize it. Switch chats on the left.`],
      ['← →', 'Move along the panel’s tabs'],
      ['↑ ↓', 'In the Assistant’s list: move between the filter and the chats; Enter opens one'],
      ['My tasks', 'What you own on every canvas, by due date (blocked last, then by priority); tick one done (Undo puts it back), click it to see it. The sidebar counts what is late and what needs you'],
      ['Changes', 'What others changed since you last looked (the count at the top of the page, or the panel’s Changes): outlined on the canvas until you leave after 10 s, or press Mark seen'],
      ['Esc', 'In the panel: back to the canvas or page'],
      ['⇧Esc', 'Close the panel from inside it'],
    ],
  ],
  [
    'Canvas',
    [
      ['Click', 'Into a note’s words: edit it right there, as it is shown (a drag moves it)'],
      ['Double-click', 'A new note on empty space; rename a note on its title'],
      ['Right-click', 'On a note or words: writing shortcuts, Comment, and questions for Claude. With ⇧: the browser’s own menu'],
      ['Tab', 'Move between notes (the toolbar comes first)'],
      ['Enter', 'Edit the selected note'],
      ['Esc', 'Stop editing (or Done in the note’s header), then clear the selection'],
      ['F2', 'Rename the selected note'],
      ['Arrow keys', 'Move the selected notes; notes in the way make room'],
      ['Drag', 'Move a note: notes in its way make room, and it stops at the dashed edge if it would go too far from the rest. Into a frame it joins it; out of its frame it leaves'],
      ['Delete', 'Delete the selected notes (they wait in Changes → ⋯ → Recently deleted)'],
      [`${mod}A`, 'Select every note'],
      [`${mod}Z / ${mac ? '⇧⌘Z' : 'Ctrl+Y'}`, 'Undo / redo; what you typed in a note undoes as one step'],
      [`${mod}F`, 'Find on this canvas; Enter and ⇧Enter step through the matches'],
      ['F', 'Read the selected note. Exit reading or Esc returns to the canvas'],
      ['S', 'State, assignee and dates of the selected note or file; its priority, estimate, labels, milestone, parent, blockers and repo files under them'],
      ['◉ button (selection)', 'State, assignee, dates and plan of every selected note at once'],
      ['👍 (proposal)', 'Vote for a proposal; again takes it back. The count stays once it is planned'],
      ['Edit · Rename (selection)', 'The same as Enter and F2, for one selected note'],
      ['Bot button (selection)', 'Ask the assistant about the selected notes'],
      ['W  (focus)', 'Fit the note to the width'],
    ],
  ],
  [
    'Writing in a note',
    [
      ['/', 'At the start of a line or after a space: headings, lists, tasks, quote, callout, code, table, flowchart, math, divider, links or a picture. Type to filter, ↑ ↓ and Enter to pick, Esc closes'],
      [`${mod}B  ${mod}I  ${mod}E  ${mod}${shift}X`, 'Bold, italic, code, strikethrough; again takes it off. With nothing selected: the word the cursor is in, or a pair to type into'],
      [`${mod}K`, 'Link the selected words: paste or type the address, Enter'],
      [`${mod}${alt}1  ${mod}${alt}2  ${mod}${alt}3`, 'Heading 1, 2 or 3; again: back to text'],
      [`${mod}${shift}8  ${mod}${shift}7  ${mod}${shift}9`, 'Bulleted, numbered or task list; again: back to text'],
      ['Enter', 'In a list: the next item, numbered on. On an empty item: the list ends'],
      [`Tab  ${shift}Tab`, 'Nest a list item under the one above, or take it back out; the numbers follow'],
      [`${mod}Enter`, 'Tick a task, or untick it (or click its [ ])'],
      ['* _ ` ~ = [ ( "', 'Typed over selected words: around them. Twice for bold: **'],
      [`${mod}V`, 'A link pasted over selected words links them'],
      ['Right-click', 'On selected words: the same options (bold, italic, strikethrough, code, a link), Turn into for headings, lists and quotes, Highlight, Comment, and Clear formatting. A faint hint beside the line you write says so'],
      ['Marks', 'A note stays formatted while you write: its Markdown marks show only where the caret is. A flowchart’s or card’s corner button opens its Markdown'],
      [`Tab  ${shift}Tab  Enter`, 'In a table: the next or previous cell (Tab in the last one adds a row), the cell below. Type in a cell as anywhere'],
      [`${alt}↑  ${alt}↓`, 'In a table: move the row up or down'],
      [`${shift}F10`, 'In a table: the row and column menu (insert, move, align, delete); the same as right-clicking a cell or a grip beside the row and above the column'],
      [`${alt}F10`, 'The format bar for the selection (it shows by itself after selecting with the mouse): ← → along it, Esc back to the words'],
    ],
  ],
  [
    'Assistant',
    [
      ['Shift+Tab', 'In the message box, switch between Propose (private preview) and Direct write (live for one message)'],
      [`${mod}V`, 'Paste a picture into an assistant chat or a comment (or drop one there); 4 per message'],
      ['Picture ▾', 'A picture of the focus, or of what the canvas shows, drawn as it looks'],
      ['← →  (picture)', 'Previous or next picture in the viewer; Esc closes it'],
    ],
  ],
  [
    'Projects',
    [
      ['F2', 'Rename the canvas in focus'],
      [`${mod}click`, 'Open a canvas in a new tab'],
      ['+', 'New canvas: blank, or from a template (← → pick one)'],
      ['▾ by the title', 'Duplicate the canvas, or offer it as a template'],
    ],
  ],
];

const SYNTAX: [string, string][] = [
  ['/', 'In a note you edit: a menu that writes any of these for you'],
  ['# Heading', 'Headings; **bold**, *italic*, `code`, lists, - [ ] tasks, tables, links'],
  ['- [ ] Walk', 'A checklist shows its progress across the whole note. Tick a box to update it.'],
  ['#368778', 'Click the swatch beside a hex colour to copy the code.'],
  ['![cover: Hill](files/hill.png)', 'Put a picture alone on the first line. Choose Use image as cover in the note tools.'],
  ['> [!tip] Title', 'A callout: note, tip, important, warning, caution, info, success'],
  ['@price = 12', 'A variable. The lines below it in the same note can use it'],
  ['@price * @count', 'A line of variables and numbers shows its result'],
  ['!(price * 1.24)', 'Inline math: + − × ÷ ^, sqrt, sin, log, abs, floor, pi…'],
  ['https://…/pull/12', "A full link into the project's linked repository shows the pull or merge request, commit, CI run or release, with its state"],
  ['{ Plan -> Build, Build -> Ship }', 'A quick diagram; click a shape or arrow to edit it'],
  ['```mermaid', 'A flowchart (flowchart LR or TD) or a sequence diagram (sequenceDiagram); other Mermaid types show as text. A flowchart shape can hold a whole canvas: click it, then Add a canvas inside'],
  ['<!-- page -->', 'Splits a note into pages that flip in place'],
  ['%% lanka A: done, owner …', "A diagram shape's state, due date and owner (click the shape to set them)"],
];

export function HelpDialog({ onClose }: { onClose(): void }) {
  const [tab, setTab] = useState<'keys' | 'syntax'>('keys');
  return (
    <Modal title="Help" onClose={onClose} width={560}>
      <div className="help-start">
        <button
          type="button"
          className="btn small primary"
          onClick={() => {
            onClose();
            startTour();
          }}
        >
          <Compass size={14} aria-hidden /> Take the tour
        </button>
        <span className="muted small">Two minutes: each part of Lanka, and what your AI agent can do. Your first tasks are in My tasks.</span>
        <button type="button" className="btn small ghost" onClick={() => (resetTips(), announce('Tips will show again'))}>
          Show tips again
        </button>
      </div>
      <div className="segmented help-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'keys'} className={tab === 'keys' ? 'is-on' : ''} onClick={() => setTab('keys')}>
          Keyboard
        </button>
        <button role="tab" aria-selected={tab === 'syntax'} className={tab === 'syntax' ? 'is-on' : ''} onClick={() => setTab('syntax')}>
          Writing notes
        </button>
      </div>
      {tab === 'keys' ? (
        SHORTCUTS.map(([group, rows]) => (
          <section key={group} className="help-group">
            <h3>{group}</h3>
            <dl className="help-list">
              {rows.map(([keys, what]) => (
                <div key={keys + what}>
                  <dt>
                    <kbd>{keys}</kbd>
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))
      ) : (
        <section className="help-group">
          <p className="muted small">Notes are Markdown. Lanka adds variables, math and quick diagrams.</p>
          <dl className="help-list help-syntax">
            {SYNTAX.map(([code, what]) => (
              <div key={code}>
                <dt>
                  <code>{code}</code>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
          <p className="muted small">The canvas called “Lanka · Math” shows the math with live examples.</p>
        </section>
      )}
    </Modal>
  );
}
