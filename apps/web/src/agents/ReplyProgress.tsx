import { useEffect, useState } from 'react';
import { reducedMotion } from '../motion.ts';

const QUEUED = ['Warming up…', 'Knocking on the door…', 'One moment…'];
const THINKING = ['Gathering the threads…', 'Connecting the dots…', 'Mulling it over…', 'Turning it around…', 'Still on it…'];

/** The visible phrase changes quietly. Assistive technology hears only the actual state changes. */
export function ReplyProgress({ picked = false }: { picked?: boolean }) {
  const phrases = picked ? THINKING : QUEUED;
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
    if (reducedMotion()) return;
    const timers = phrases.slice(1).map((_, i) => setTimeout(() => setIndex(i + 1), 5000 * (i + 1)));
    return () => timers.forEach(clearTimeout);
  }, [phrases]);
  return (
    <>
      <span className="chat-ring" aria-hidden />
      <span className="reply-phrase" aria-hidden>{phrases[index] ?? phrases[0]}</span>
      <span className="sr-only">{picked ? 'Preparing a reply' : 'Message queued'}</span>
    </>
  );
}
