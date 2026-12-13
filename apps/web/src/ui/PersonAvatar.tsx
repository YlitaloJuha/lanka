// A person's initials in their colour, with a green dot while they have Lanka open. Its name is its label; its detail
// popover gives the name, their role here and whether they are online.

import type { ReactNode } from 'react';
import { colorFor, initials } from '../presence.ts';
import { Detail, DetailCard } from './Detail.tsx';

/** Online or away, as a dot and a word (for detail popovers). */
export const Presence = ({ online }: { online: boolean }) => (
  <span className={`lk-tip-presence${online ? ' is-on' : ''}`}>
    <span className="lk-tip-dot" aria-hidden /> {online ? 'Online' : 'Away'}
  </span>
);

/** A person in a detail popover: their avatar and name, online or away, their role here. */
export function PersonCard({ id, name, online, role, children }: { id: string; name: string; online?: boolean; role?: string; children?: ReactNode }) {
  return (
    <DetailCard
      icon={
        <span className="avatar" style={{ background: colorFor(id), width: 20, height: 20, fontSize: 8 }} aria-hidden>
          {initials(name)}
        </span>
      }
      title={name}
      aside={online === undefined ? undefined : <Presence online={online} />}
      sub={role}
    >
      {children}
    </DetailCard>
  );
}

/** `detail={false}`: what holds it gives the detail popover (a button with the person in it). */
export function PersonAvatar({ id, name, size = 28, online, role, tabbable, detail = true }: { id: string; name: string; size?: number; online?: boolean; role?: string; tabbable?: boolean; detail?: boolean }) {
  return (
    <Detail
      className="avatar-wrap"
      label={online === undefined ? name : `${name}, ${online ? 'online' : 'away'}`}
      tabbable={tabbable}
      tip={detail && <PersonCard id={id} name={name} {...(online === undefined ? {} : { online })} {...(role ? { role } : {})} />}
    >
      <span className="avatar" style={{ background: colorFor(id), width: size, height: size, fontSize: size * 0.38 }}>
        {initials(name)}
      </span>
      {online && <span className="online-dot" />}
    </Detail>
  );
}
