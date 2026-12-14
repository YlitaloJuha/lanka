import { beforeEach, describe, expect, it } from 'vitest';
import { SIZES, readFrame, tabFor } from './frame.ts';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
});

describe('the frame per browser', () => {
  it('starts with the panel closed at its usual widths', () => {
    expect(readFrame()).toEqual({ panel: false, tab: 'tasks', assistant: false, size: { sidebar: SIZES.sidebar.initial, panel: SIZES.panel.initial, list: SIZES.list.initial, assistant: SIZES.assistant.initial, assistantWidth: SIZES.assistantWidth.initial } });
  });

  it('keeps what was saved, with widths kept in bounds and an unknown tab dropped', () => {
    store.set('lanka.frame', JSON.stringify({ panel: true, tab: 'sideways', size: { sidebar: 9000, panel: 10, list: 300 } }));
    expect(readFrame()).toEqual({ panel: true, tab: 'tasks', assistant: false, size: { sidebar: SIZES.sidebar.max, panel: SIZES.panel.min, list: 300, assistant: SIZES.assistant.initial, assistantWidth: SIZES.assistantWidth.initial } });
  });

  it('can restore the compact chat independently of the collapsed sidebar', () => {
    store.set('lanka.frame', JSON.stringify({ assistant: 'collapsed' }));
    expect(readFrame().assistant).toBe('collapsed');
    expect(readFrame().collapsed).toBeUndefined();
  });

  it('starts over from a damaged entry', () => {
    store.set('lanka.frame', '{nope');
    expect(readFrame().panel).toBe(false);
  });
});

describe('a browser that had the old window layout (lanka.layout)', () => {
  it('keeps its widths and the canvas window that was open on the right, then forgets the old keys', () => {
    store.set('lanka.layout', JSON.stringify({ open: { left: 'projects', right: 'comments', bottomLeft: 'agents', bottomRight: null }, places: { agents: 'right-bottom' }, size: { left: 300, right: 420, bottom: 360, list: 260 }, maximised: true, hidden: false }));
    store.set('lanka.tourLayout', JSON.stringify({ open: {} }));
    expect(readFrame()).toEqual({ panel: true, tab: 'comments', assistant: false, size: { sidebar: 300, panel: 420, list: 260, assistant: SIZES.assistant.initial, assistantWidth: SIZES.assistantWidth.initial } });
    expect(store.has('lanka.layout') || store.has('lanka.tourLayout')).toBe(false);
    expect(JSON.parse(store.get('lanka.frame')!).tab).toBe('comments');
  });

  it('opens Tasks for the old Tasks window (features), and nothing for windows that are now elsewhere', () => {
    store.set('lanka.layout', JSON.stringify({ open: { right: 'features' }, size: {} }));
    expect(readFrame()).toMatchObject({ panel: true, tab: 'tasks' });
    store.set('lanka.layout', JSON.stringify({ open: { left: 'projects', right: 'notifications', bottomRight: 'git' } }));
    store.delete('lanka.frame');
    expect(readFrame()).toMatchObject({ panel: false, tab: 'tasks' });
  });

  it('starts over when the old entry is damaged or hidden everything', () => {
    store.set('lanka.layout', '[1,');
    expect(readFrame().panel).toBe(false);
    store.delete('lanka.frame');
    store.set('lanka.layout', JSON.stringify({ open: { right: 'history' }, hidden: true }));
    expect(readFrame().panel).toBe(false);
  });
});

describe('the tab the panel shows', () => {
  it('is the one picked when the page has it', () => {
    expect(tabFor('history', ['details', 'comments', 'history'])).toBe('history');
  });

  it('is its twin for the other subject: a note’s details and history, the canvas’s tasks and changes', () => {
    expect(tabFor('tasks', ['details', 'comments', 'history'])).toBe('details');
    expect(tabFor('details', ['tasks', 'changes', 'comments'])).toBe('tasks');
    expect(tabFor('changes', ['details', 'comments', 'history'])).toBe('history');
    expect(tabFor('history', ['tasks', 'changes', 'comments'])).toBe('changes');
  });

  it('is the first there is otherwise, and none on a page without tabs', () => {
    expect(tabFor('comments', ['details'])).toBe('details');
    expect(tabFor('details', [])).toBeUndefined();
  });
});
