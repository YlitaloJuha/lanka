// One-time tips: a small card at the page's bottom right (beside the panel when it's open) the first time someone meets a thing. Each shows until "Got it"; "No
// more tips" stops them (Help → Show tips again brings them back). The tour's offer takes the same place first; tips wait while it runs.
// At most one tip per visit (page load), and only on the page that asked for it.

import { useSyncExternalStore } from 'react';
import { Compass, Lightbulb } from 'lucide-react';
import type { TipId } from '@lanka/core';
import { onboardingNow, seenTip, setTipsOff, setTour, startTour, useOnboarding } from '../shell/onboarding.ts';
import { usePageBox } from '../ui/pageBox.ts';
import { usePathname } from '../router.ts';
import { LookQuestion } from '../shell/LookQuestion.tsx';
import { useLookQuestion } from '../shell/look-sync.ts';

const TIP_TEXT: Record<TipId, { title: string; text: string }> = {
  canvas: { title: 'A canvas', text: 'Double-click empty space to write a note; click into a note to edit it. Drag notes by their header. Press ? for every shortcut.' },
  select: { title: 'A selected note', text: 'Press S to give it a state, an owner and a due date. Enter edits the note. Press F to read it, then Exit reading or Esc to return.' },
  diagram: { title: 'Diagrams', text: 'Change the shape here, or give it an icon or a picture. Drag from one shape to another to connect them.' },
  features: { title: 'Tasks', text: 'Everything this canvas tracks, by state. Click a row: Lanka takes you there and fades the rest.' },
  changes: { title: 'What changed', text: 'Outlines mark changed notes. Open Changes in the panel (⌘.) for the full list, including who changed each note and when.' },
  comments: { title: 'Comments', text: 'Type @ to mention someone: they get a notification. Show takes you to the note.' },
  agents: { title: 'Assistant', text: 'Choose an assistant beside the model picker. Ask about the whole canvas or use Pick area to focus on a few notes.' },
};

let queue: { id: TipId; path: string }[] = [];
/** A tip was put away this visit: the rest wait for the next one. */
let doneThisVisit = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((cb) => cb());

/** Shows a tip, once per person, unless they turned tips off; on this page only. */
export function showTip(id: TipId) {
  const s = onboardingNow();
  if (!s || s.tipsOff || doneThisVisit || s.tips.includes(id) || queue.some((t) => t.id === id)) return;
  queue = [...queue, { id, path: location.pathname }];
  emit();
}

const useQueue = () =>
  useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => queue,
  );

export function TipHost() {
  const s = useOnboarding();
  const q = useQueue();
  const path = usePathname();
  // On a canvas (its first stop): never beside the New canvas prompt of a first start
  const offer = !!s && s.tour === undefined && path.startsWith('/c/');
  const touring = !!s?.tour && typeof s.tour === 'object';
  const id = s && !s.tipsOff && !offer && !touring ? q.find((t) => t.path === path && !s.tips.includes(t.id))?.id : undefined;
  const question = useLookQuestion();
  const asking = !!question && !touring;
  const page = usePageBox(!!id || offer || asking);
  const place = page && { right: page.right + 12, bottom: page.bottom + 12, maxWidth: page.width - 24 };
  if (asking) return <LookQuestion account={question.look} style={place} />;
  if (offer)
    return (
      <aside className="tip-card tour-offer" role="status" aria-label="A tour of Lanka" style={place}>
        <Compass size={16} className="tip-icon" aria-hidden />
        <div className="tip-body">
          <b>A 2-minute tour?</b>
          <p>Explore the canvas, track tasks and connect an assistant. Stop any time.</p>
          <div className="tip-actions">
            <button type="button" className="btn small primary" onClick={startTour}>
              Start the tour
            </button>
            <button type="button" className="btn small ghost" onClick={() => setTour('later')}>
              Later
            </button>
          </div>
        </div>
      </aside>
    );
  if (!id) return null;
  const done = () => {
    seenTip(id);
    doneThisVisit = true;
    queue = [];
    emit();
  };
  return (
    <aside className="tip-card" role="status" aria-label={`Tip: ${TIP_TEXT[id].title}`} key={id} style={place}>
      <Lightbulb size={16} className="tip-icon" aria-hidden />
      <div className="tip-body">
        <b>{TIP_TEXT[id].title}</b>
        <p>{TIP_TEXT[id].text}</p>
        <div className="tip-actions">
          <button type="button" className="btn small primary" onClick={done}>
            Got it
          </button>
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              setTipsOff(true);
              queue = [];
              emit();
            }}
          >
            No more tips
          </button>
        </div>
      </div>
    </aside>
  );
}
