// A look follows its account: this browser keeps a copy, so a page paints at once, and settles to the account's after. Changes go
// up shortly after they're made; other browsers hear by the `look` event, or when they next get focus (they may have slept). What
// happens when they differ is core's `lookStep`. `lanka.lookSync` holds the mark; "off" keeps this browser out of it (the browser tests).

import { useSyncExternalStore } from 'react';
import { canonicalLook, lookStep, type AccountLook, type LookMark } from '@lanka/core';
import { mePrefs } from '@lanka/core';
import { onMeChange } from '../data/me.ts';
import { onLookEdited } from './look.ts';
import { localChoices, showChoices } from './theme.ts';

const KEY = 'lanka.lookSync';
const SEND_AFTER_MS = 400;
const LOOK_AGAIN_MS = 10_000;
const put = (body: string, keepalive = false) => fetch('/api/me/look', { method: 'PUT', headers: { 'content-type': 'application/json' }, body, keepalive }).catch(() => undefined);

let me: string | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let sending = false;
let sendAgain = false;
/** Grows with each send: an answer to a read begun before it is out of date. */
let sends = 0;
let lastRead = 0;
let question: AccountLook | undefined;
let trouble = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

const isOff = () => localStorage.getItem(KEY) === 'off';

function readMark(): LookMark | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as LookMark | null;
    return v && typeof v.user === 'string' && typeof v.at === 'number' && typeof v.seen === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
}

const writeMark = (mark: LookMark) => {
  if (!isOff()) localStorage.setItem(KEY, JSON.stringify(mark));
};

function setQuestion(next: AccountLook | undefined) {
  if (next === question) return;
  question = next;
  emit();
}

function setTrouble(next: boolean) {
  if (next === trouble) return;
  trouble = next;
  emit();
}

function take(user: string, account: AccountLook) {
  const there = canonicalLook(account.look);
  const differs = there !== canonicalLook(localChoices());
  writeMark({ user, at: account.at, seen: there });
  setQuestion(undefined);
  if (differs) showChoices(account.look);
}

async function send() {
  clearTimeout(timer);
  timer = undefined;
  if (sending) {
    sendAgain = true;
    return;
  }
  const user = me;
  if (!user) return;
  sending = true;
  sends++;
  const look = localChoices();
  const res = await put(JSON.stringify(look));
  sending = false;
  const saved = res?.ok ? ((await res.json()) as AccountLook) : undefined;
  if (me === user) {
    setTrouble(!saved);
    if (saved) {
      writeMark({ user, at: saved.at, seen: canonicalLook(look) });
      setQuestion(undefined);
    }
  }
  if (sendAgain) {
    sendAgain = false;
    void send();
  }
}

function settle(user: string, account: AccountLook) {
  if (me !== user || timer || sending || isOff()) return;
  const step = lookStep(user, readMark(), canonicalLook(localChoices()), account);
  if (step === 'push') void send();
  else if (step === 'ask') setQuestion(account);
  else take(user, account);
}

async function read() {
  const user = me;
  const began = sends;
  lastRead = Date.now();
  const res = await fetch('/api/me/look').catch(() => undefined);
  if (!user || !res?.ok) return;
  const account = (await res.json()) as AccountLook;
  if (began === sends) settle(user, account);
}

function edited() {
  if (!me) return;
  const mark = readMark();
  if (mark?.user === me) writeMark({ ...mark, changedAt: Date.now() });
  clearTimeout(timer);
  timer = setTimeout(() => void send(), SEND_AFTER_MS);
}

/** Leaving or reloading: what waits goes now. */
function leaving() {
  if (!timer || !me) return;
  clearTimeout(timer);
  timer = undefined;
  void put(JSON.stringify(localChoices()), true);
}

function lookAgain() {
  if (document.hidden || Date.now() - lastRead < LOOK_AGAIN_MS) return;
  void read();
}

/** Keeps this browser and this person's account together until the returned function is called. */
export function startLookSync(user: string): () => void {
  if (isOff()) return () => {};
  me = user;
  const stopEdits = onLookEdited(edited);
  // The account's look is in the person's own doc: another window's or device's change arrives there
  let seenAt = -1;
  const stopEvents = onMeChange((doc) => {
    const p = mePrefs(doc);
    if (p.lookAt === seenAt) return;
    seenAt = p.lookAt;
    const account: AccountLook = { look: p.look, at: p.lookAt };
    const mark = readMark();
    if (!account.at || (mark?.user === user && account.at <= mark.at)) return;
    settle(user, account);
  });
  window.addEventListener('pagehide', leaving);
  window.addEventListener('focus', lookAgain);
  window.addEventListener('online', lookAgain);
  document.addEventListener('visibilitychange', lookAgain);
  void read();
  return () => {
    stopEdits();
    stopEvents();
    window.removeEventListener('pagehide', leaving);
    window.removeEventListener('focus', lookAgain);
    window.removeEventListener('online', lookAgain);
    document.removeEventListener('visibilitychange', lookAgain);
    clearTimeout(timer);
    timer = undefined;
    me = undefined;
    question = undefined;
    trouble = false;
  };
}

/** The person's answer when this browser has a look of its own and the account another. */
export function answerLookQuestion(keep: 'account' | 'browser') {
  const user = me;
  if (!user || !question) return;
  if (keep === 'account') take(user, question);
  else void send();
}

const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => void subs.delete(fn);
};

/** The account's look, while this browser waits for an answer. */
export const useLookQuestion = () => useSyncExternalStore(subscribe, () => question);
/** The last change didn't reach the account. */
export const useLookTrouble = () => useSyncExternalStore(subscribe, () => trouble);
