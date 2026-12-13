// Presence identity in Yjs awareness. The server writes it from the session, so names can't be faked.

/** People's colours: white initials on each at least 4.5:1. */
export const PERSON_COLORS = ['#e1292f', '#c54f07', '#926e08', '#278457', '#0e8375', '#0076d1', '#3e63dd', '#8e4ec6', '#d22d96', '#956c49'];

export function colorFor(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0;
  return PERSON_COLORS[Math.abs(h) % PERSON_COLORS.length]!;
}

/** The awareness `user` field (also what y-codemirror reads for remote carets). */
export interface PresenceUser {
  id: string;
  name: string;
  color: string;
  colorLight: string;
}

export function presenceUser(u: { id: string; name: string }): PresenceUser {
  const color = colorFor(u.id);
  return { id: u.id, name: u.name, color, colorLight: `${color}33` };
}
