// Arrow types on flowcharts (core ARROW_TYPES): each type's Lucide icon, for the popover and for the symbol painted on
// its arrow (trackBadges.ts paintArrowTypes). markdown.css gives each type its line and its flow.

import type { ArrowType } from '@lanka/core';
import type { LucideIconData } from 'lucide-react';
import * as arrowRight from 'lucide-react/dist/esm/icons/arrow-right.mjs';
import * as squareFunction from 'lucide-react/dist/esm/icons/square-function.mjs';
import * as zap from 'lucide-react/dist/esm/icons/zap.mjs';
import * as database from 'lucide-react/dist/esm/icons/database.mjs';
import * as link from 'lucide-react/dist/esm/icons/link.mjs';
import * as triangleExclamationPoint from 'lucide-react/dist/esm/icons/triangle-exclamation-point.mjs';
import * as lock from 'lucide-react/dist/esm/icons/lock.mjs';
import * as handshake from 'lucide-react/dist/esm/icons/handshake.mjs';
import * as play from 'lucide-react/dist/esm/icons/play.mjs';
import * as pkg from 'lucide-react/dist/esm/icons/package.mjs';

/** A per-icon module's elements: it exports them as `__iconData` beside the component, though its types name only the component. */
const data = (icon: object) => (icon as { __iconData: LucideIconData }).__iconData;

/** The plain flow line's icon, for the popover (it has no symbol on the diagram). */
export const FLOW_ICON = data(arrowRight);

export const ARROW_ICONS: Record<ArrowType, LucideIconData> = {
  call: data(squareFunction),
  event: data(zap),
  data: data(database),
  depends: data(link),
  error: data(triangleExclamationPoint),
  blocks: data(lock),
  handoff: data(handshake),
  trigger: data(play),
  physical: data(pkg),
};

const SVG = 'http://www.w3.org/2000/svg';

/** A type's icon as SVG elements in a 24-unit box, for a diagram's own SVG. */
export function iconElements(type: ArrowType): SVGElement[] {
  return ARROW_ICONS[type].node.map(([tag, attrs]) => {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) if (k !== 'key') el.setAttribute(k, String(v));
    return el;
  });
}
