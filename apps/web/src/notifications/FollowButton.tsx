// Unfollow a comment thread: no more notifications about its replies (mentions still come).

import { Bell, BellOff } from 'lucide-react';
import { follows, setFollowing, useNotifyPrefs } from './prefs.ts';

export function FollowButton({ threadId, compact }: { threadId: string; compact?: boolean }) {
  const prefs = useNotifyPrefs();
  const on = follows(prefs, threadId);
  const label = on ? 'Unfollow thread' : 'Follow thread';
  const title = on ? 'No more notifications about replies here (mentions still come)' : 'Notifications about replies here again';
  return (
    <button type="button" className={compact ? 'icon' : 'btn small'} aria-label={label} title={title} disabled={!prefs} onClick={() => void setFollowing(threadId, !on).catch(() => {})}>
      {on ? <BellOff size={compact ? 15 : 12} /> : <Bell size={compact ? 15 : 12} />}
      {!compact && (on ? ' Unfollow' : ' Follow')}
    </button>
  );
}
