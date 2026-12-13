// What the chat is doing, as a mood, said in words when it changes (announce): ready, working, waiting for you, done, trouble.

import { useEffect, useRef, useState } from 'react';
import { announce } from '../ui/announce.ts';

export type Mood = 'idle' | 'thinking' | 'waiting' | 'done' | 'error';

export const MOOD_WORDS: Record<Mood, string> = {
  idle: 'The assistant is ready',
  thinking: 'The assistant is working',
  waiting: 'The assistant is waiting for you',
  done: 'The assistant is done',
  error: 'The assistant ran into a problem',
};

/** What the chat is doing, as a mood: `done` lingers a few seconds after the work ends. Told in words when it changes. */
export function useMood(raw: Mood, on: boolean): Mood {
  const [done, setDone] = useState(false);
  const was = useRef<Mood>(raw);
  useEffect(() => {
    const before = was.current;
    was.current = raw;
    if (before === 'thinking' && raw === 'idle') {
      setDone(true);
      const t = setTimeout(() => setDone(false), 4000);
      return () => clearTimeout(t);
    }
    setDone(false);
  }, [raw]);
  const mood = raw === 'idle' && done ? 'done' : raw;
  const told = useRef<Mood>('idle');
  useEffect(() => {
    if (on && mood !== told.current) announce(MOOD_WORDS[mood], mood === 'waiting' || mood === 'error' ? 'assertive' : 'polite');
    told.current = mood;
  }, [mood, on]);
  return mood;
}
