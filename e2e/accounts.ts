// The test people: each one's engine (their name) and their account on the host.

export const ANN = { name: 'Ann Admin' };
export const BEA = { name: 'Bea Builder' };

/** The host's teams: Ann is in Team A only, Bea in both. */
export const TEAMS = { 'team-a': 'Team A', 'team-b': 'Team B' } as const;
