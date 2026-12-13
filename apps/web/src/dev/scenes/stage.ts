// The panel's size and the scene's stage on its card. The panel is laid out at 1400×875 and saved at 1.6× (2240×1400), so
// the scene runs at the app's own size, unscaled: popovers and menus land where the app puts them.

export const PANEL = { w: 1400, h: 875, dpr: 1.6 };
export const CARD = { x: 80, y: 295, w: 1240, h: 510, pad: 25 };
/** Where the scene's windows go, in the app's pixels: the card's inside. Nothing reaches its edge. */
export const STAGE = { x: CARD.x + CARD.pad, y: CARD.y + CARD.pad, w: CARD.w - 2 * CARD.pad, h: CARD.h - 2 * CARD.pad };
