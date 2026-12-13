// What you want to hear about: a level per project, unfollowed threads, the daily digest (in your own doc), shared by the
// the bell's popover, the project dialog and comment threads.

import { notifyPrefsOf, setFollowing as followIn, setNotifyLevel as levelIn, setPref, type NotifyLevel, type NotifyPrefs } from '@lanka/core';
import { meDoc, useMeDoc } from '../data/me.ts';
import { useStable } from '../data/project.ts';

export function useNotifyPrefs(): NotifyPrefs | undefined {
  const doc = useMeDoc();
  return useStable(doc ? notifyPrefsOf(doc) : undefined);
}

export const levelOf = (p: NotifyPrefs | undefined, projectId: string): NotifyLevel => p?.levels[projectId] ?? 'all';
export const follows = (p: NotifyPrefs | undefined, threadId: string) => !p?.unfollowed.includes(threadId);

function own() {
  const doc = meDoc();
  if (!doc) throw new Error('Your settings aren’t loaded yet. Try again in a moment.');
  return doc;
}

export const setNotifyLevel = async (projectId: string, level: NotifyLevel) => levelIn(own(), projectId, level);
export const setFollowing = async (threadId: string, follow: boolean) => followIn(own(), threadId, follow);
export const setDigest = async (on: boolean) => setPref(own(), 'digest', on);
