import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { EMPTY_ONBOARDING } from '../team/onboarding.ts';
import { DocError } from './values.ts';
import { ORIGIN_ME, markFeaturesSeen, markNotificationsRead, markSeen, mePrefs, notificationsOf, notifyPrefsOf, seenAt, setCodeFolder, setFollowing, setNotifyLevel, setPref } from './me-doc.ts';

const T0 = '2026-11-01T10:00:00.000Z';
const T1 = '2026-11-02T10:00:00.000Z';
const T2 = '2026-11-03T10:00:00.000Z';

describe('notifications', () => {
  it('are read from what the engine wrote; the person and the agent read apart', () => {
    const doc = new Y.Doc();
    const all = doc.getMap('notifications');
    all.set('a', { kind: 'mention', at: T0, data: { by: 'Bea', canvasId: 'C1', text: 'Look' } });
    all.set('b', { kind: 'reply', at: T1, data: { by: 'Bea' } });
    all.set('junk', { kind: 'nope', at: T1, data: {} });
    doc.getMap('agentRead').set('a', { agent1: T1 });
    expect(notificationsOf(doc)).toEqual([
      { id: 'b', kind: 'reply', at: T1, data: { by: 'Bea' }, read: false, agentRead: false },
      { id: 'a', kind: 'mention', at: T0, data: { by: 'Bea', canvasId: 'C1', text: 'Look' }, read: false, agentRead: true },
    ]);
    expect(notificationsOf(doc, { unread: true }).map((n) => n.id)).toEqual(['b', 'a']);
    markNotificationsRead(doc, ['a']);
    expect(notificationsOf(doc, { unread: true }).map((n) => n.id)).toEqual(['b']);
    markNotificationsRead(doc, 'all');
    expect(notificationsOf(doc, { unread: true })).toEqual([]);
  });
});

describe('seen marks', () => {
  it('per canvas and per project', () => {
    const doc = new Y.Doc();
    markSeen(doc, 'C1', { at: T0 });
    markSeen(doc, 'C1', { at: T1 });
    markFeaturesSeen(doc, 'P1', { at: T2 });
    expect(seenAt(doc, 'C1')).toBe(T1);
    expect(doc.getMap('featuresSeen').toJSON()).toEqual({ P1: T2 });
    expect(() => markSeen(doc, 'bad id')).toThrow(DocError);
  });
});

describe('transactions', () => {
  it('each writer is one transaction with the me origin, or the one given', () => {
    const doc = new Y.Doc();
    const seen: unknown[] = [];
    doc.on('afterTransaction', (tr: Y.Transaction) => seen.push(tr.origin));
    markSeen(doc, 'C1');
    markSeen(doc, 'C2', { origin: 'window' });
    expect(seen).toEqual([ORIGIN_ME, 'window']);
  });
});

it('the look keeps when it changed, for browsers that follow it', () => {
  const doc = new Y.Doc();
  expect(mePrefs(doc).lookAt).toBe(0);
  setPref(doc, 'lookAt', 1700000000000);
  expect(mePrefs(doc).lookAt).toBe(1700000000000);
  expect(() => setPref(doc, 'lookAt', -1)).toThrow();
});

describe('notify levels and follows', () => {
  it('levels per project (everything when unset), unfollowed threads, the digest', () => {
    const doc = new Y.Doc();
    setNotifyLevel(doc, 'P1', 'mentions');
    setNotifyLevel(doc, 'P2', 'off');
    setNotifyLevel(doc, 'P2', 'all');
    setFollowing(doc, 'T1', false, { at: T0 });
    setFollowing(doc, 'T2', false);
    setFollowing(doc, 'T2', true);
    setPref(doc, 'digest', false);
    expect(notifyPrefsOf(doc)).toEqual({ levels: { P1: 'mentions' }, unfollowed: ['T1'], digest: false });
    expect(() => setNotifyLevel(doc, 'P1', 'some' as 'off')).toThrow(DocError);
  });
});

describe('prefs', () => {
  it('defaults until set; each is checked', () => {
    const doc = new Y.Doc();
    expect(mePrefs(doc)).toEqual({ look: {}, lookAt: 0, onboarding: EMPTY_ONBOARDING, wheel: 'pan', thinking: { model: '', effort: '' }, digest: true, codeFolders: {} });
    setPref(doc, 'look', { theme: 'dark', accent: '#ff0000' });
    setPref(doc, 'wheel', 'zoom');
    setPref(doc, 'thinking', { model: 'claude-sonnet-5-5', effort: 'high' });
    setPref(doc, 'onboarding', { ...EMPTY_ONBOARDING, done: ['canvas'], tour: 'done' } as typeof EMPTY_ONBOARDING);
    setCodeFolder(doc, 'P1', '/Users/ann/code/lanka');
    expect(mePrefs(doc)).toEqual({
      look: { theme: 'dark', accent: '#ff0000' },
      lookAt: 0,
      onboarding: { ...EMPTY_ONBOARDING, done: ['canvas'], tour: 'done' },
      wheel: 'zoom',
      thinking: { model: 'claude-sonnet-5-5', effort: 'high' },
      digest: true,
      codeFolders: { P1: '/Users/ann/code/lanka' },
    });
    setCodeFolder(doc, 'P1', null);
    expect(mePrefs(doc).codeFolders).toEqual({});
    expect(() => setPref(doc, 'wheel', 'spin' as 'pan')).toThrow(DocError);
    expect(() => setPref(doc, 'thinking', { model: 'not a model!', effort: 'high' } as never)).toThrow(DocError);
    expect(() => setPref(doc, 'thinking', { model: 'claude-opus-5-5', effort: 'huge' } as never)).toThrow(DocError);
    expect(() => setPref(doc, 'chatTabs' as 'wheel', { open: [] } as never)).toThrow(DocError);
    expect(() => setPref(doc, 'digest', 'yes' as unknown as boolean)).toThrow(DocError);
    expect(() => setCodeFolder(doc, 'P1', 'relative/path')).toThrow(DocError);
  });

  it('reads junk as the default', () => {
    const doc = new Y.Doc();
    const prefs = doc.getMap('prefs');
    prefs.set('look', { theme: 'neon', accent: 'red' });
    prefs.set('onboarding', { done: ['nope', 'canvas'], tips: 'x', hidden: 1, welcomeId: 'W1', tasks: { note: 'N2' } });
    prefs.set('wheel', 3);
    prefs.set('digest', 'no');
    expect(mePrefs(doc)).toEqual({ look: {}, lookAt: 0, onboarding: { ...EMPTY_ONBOARDING, done: ['canvas'] }, wheel: 'pan', thinking: { model: '', effort: '' }, digest: true, codeFolders: {} });
  });

  it('reads the old Normal and Demanding as a model and an effort', () => {
    const doc = new Y.Doc();
    doc.getMap('prefs').set('thinking', 'demanding');
    expect(mePrefs(doc).thinking).toEqual({ model: 'claude-opus-5-5', effort: 'xhigh' });
    doc.getMap('prefs').set('thinking', 'normal');
    expect(mePrefs(doc).thinking).toEqual({ model: 'claude-opus-5-5', effort: 'medium' });
  });

  it('takes any model id, blank as the CLI default, and only the supported Codex override', () => {
    const doc = new Y.Doc();
    setPref(doc, 'thinking', { model: 'my-own:model/1', effort: '', models: { codex: 'gpt-5', antigravity: 'a-1', gemini: 'gemini-2.5-pro' } as never });
    expect(mePrefs(doc).thinking).toEqual({ model: 'my-own:model/1', effort: '', models: { codex: 'gpt-5' } });
    doc.getMap('prefs').set('thinking', { model: 'a b', effort: 'low' });
    expect(mePrefs(doc).thinking).toEqual({ model: '', effort: '' });
  });

  it('keeps Codex reasoning effort separate from Claude and drops unsupported or default values', () => {
    const doc = new Y.Doc();
    const base = { model: 'opus', effort: 'max', models: { codex: 'gpt-5' } };
    const read = (codex: string) => {
      doc.getMap('prefs').set('thinking', { ...base, efforts: { codex } });
      return mePrefs(doc).thinking;
    };
    expect(read('high')).toEqual({ ...base, efforts: { codex: 'high' } });
    expect(read('')).toEqual(base);
    expect(read('max')).toEqual(base);
  });

  it('drops an old chatTabs pref: not read, not offered', () => {
    const doc = new Y.Doc();
    doc.getMap('prefs').set('chatTabs', { open: ['C1', 'C2'], active: 'C2' });
    expect('chatTabs' in mePrefs(doc)).toBe(false);
  });
});

