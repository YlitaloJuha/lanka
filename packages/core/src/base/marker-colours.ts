/** The highlighter's colours. */
export const MARKER_COLOURS = ['yellow', 'green', 'pink', 'blue'] as const;
export type MarkerColour = (typeof MARKER_COLOURS)[number];
export const isMarkerColour = (v: unknown): v is MarkerColour => MARKER_COLOURS.includes(v as MarkerColour);
