// The tour's highlight: the boxes it outlines drawn as one shape (their union, corners rounded).

export type Box = { x: number; y: number; w: number; h: number };

/** Edges of smaller boxes within `tol` of a bigger box's edge line up with it, so the outline has no small steps. */
export function snapBoxes(boxes: readonly Box[], tol = 8): Box[] {
  const order = boxes.map((b, i) => ({ b, i })).sort((a, z) => z.b.w * z.b.h - a.b.w * a.b.h);
  const xs: number[] = [];
  const ys: number[] = [];
  const out: Box[] = [...boxes];
  const near = (v: number, lines: number[]) => lines.find((l) => Math.abs(l - v) <= tol) ?? v;
  for (const { b, i } of order) {
    const x1 = near(b.x, xs);
    const x2 = near(b.x + b.w, xs);
    const y1 = near(b.y, ys);
    const y2 = near(b.y + b.h, ys);
    out[i] = x2 - x1 >= 1 && y2 - y1 >= 1 ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : b;
    xs.push(out[i]!.x, out[i]!.x + out[i]!.w);
    ys.push(out[i]!.y, out[i]!.y + out[i]!.h);
  }
  return out;
}

/** Boxes side by side with a gap of up to `gap` get a bridge across it, so a button and the panel it opens are one shape. */
export function bridgeBoxes(boxes: readonly Box[], gap = 16): Box[] {
  const out = [...boxes];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i]!, boxes[j]!];
      const top = Math.max(a.y, b.y);
      const bottom = Math.min(a.y + a.h, b.y + b.h);
      const left = Math.max(a.x, b.x);
      const right = Math.min(a.x + a.w, b.x + b.w);
      if (bottom > top && left - right > 0 && left - right <= gap) out.push({ x: right, y: top, w: left - right, h: bottom - top });
      if (right > left && top - bottom > 0 && top - bottom <= gap) out.push({ x: left, y: bottom, w: right - left, h: top - bottom });
    }
  return out;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** The outline of the boxes' union as an SVG path: a loop per separate shape, corners rounded by up to `radius`. */
export function outlinePath(boxes: readonly Box[], radius = 8): string {
  const live = boxes.filter((b) => b.w > 0.5 && b.h > 0.5);
  if (!live.length) return '';
  const xs = [...new Set(live.flatMap((b) => [b.x, b.x + b.w]))].sort((a, b) => a - b);
  const ys = [...new Set(live.flatMap((b) => [b.y, b.y + b.h]))].sort((a, b) => a - b);
  const cols = xs.length - 1;
  const rows = ys.length - 1;
  const filled: boolean[] = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const cx = (xs[i]! + xs[i + 1]!) / 2;
      const cy = (ys[j]! + ys[j + 1]!) / 2;
      filled[j * cols + i] = live.some((b) => cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h);
    }
  const at = (i: number, j: number) => i >= 0 && j >= 0 && i < cols && j < rows && filled[j * cols + i]!;

  // Cell sides on the boundary, clockwise on screen (y down): grid corner → grid corner
  const edges = new Map<string, [number, number][]>();
  const add = (a: [number, number], b: [number, number]) => {
    const key = `${a[0]},${a[1]}`;
    edges.set(key, [...(edges.get(key) ?? []), b]);
  };
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      if (!at(i, j)) continue;
      if (!at(i, j - 1)) add([i, j], [i + 1, j]);
      if (!at(i + 1, j)) add([i + 1, j], [i + 1, j + 1]);
      if (!at(i, j + 1)) add([i + 1, j + 1], [i, j + 1]);
      if (!at(i - 1, j)) add([i, j + 1], [i, j]);
    }

  const loops: [number, number][][] = [];
  for (const [start, nexts] of edges) {
    while (nexts.length) {
      const first = start.split(',').map(Number) as [number, number];
      const loop: [number, number][] = [first];
      let to = nexts.shift()!;
      while (`${to[0]},${to[1]}` !== start || loop.length < 2) {
        loop.push(to);
        const out = edges.get(`${to[0]},${to[1]}`);
        if (!out?.length) break;
        to = out.shift()!;
      }
      loops.push(loop);
    }
  }

  return loops
    .map((loop) => {
      const pts = loop.map(([i, j]) => [xs[i]!, ys[j]!] as [number, number]);
      // Corners only: drop points on a straight run
      const corners = pts.filter((p, k) => {
        const a = pts[(k - 1 + pts.length) % pts.length]!;
        const b = pts[(k + 1) % pts.length]!;
        return !((a[0] === p[0] && p[0] === b[0]) || (a[1] === p[1] && p[1] === b[1]));
      });
      if (corners.length < 3) return '';
      const n = corners.length;
      const round = corners.map((v, k) => {
        const p = corners[(k - 1 + n) % n]!;
        const q = corners[(k + 1) % n]!;
        const inLen = Math.hypot(p[0] - v[0], p[1] - v[1]);
        const outLen = Math.hypot(q[0] - v[0], q[1] - v[1]);
        const r = Math.min(radius, inLen / 2, outLen / 2);
        const a = [v[0] + ((p[0] - v[0]) / inLen) * r, v[1] + ((p[1] - v[1]) / inLen) * r];
        const b = [v[0] + ((q[0] - v[0]) / outLen) * r, v[1] + ((q[1] - v[1]) / outLen) * r];
        const k1 = 0.5523;
        const c1 = [a[0]! + (v[0] - a[0]!) * k1, a[1]! + (v[1] - a[1]!) * k1];
        const c2 = [b[0]! + (v[0] - b[0]!) * k1, b[1]! + (v[1] - b[1]!) * k1];
        return { a, b, c1, c2 };
      });
      const xy = (p: number[]) => `${r1(p[0]!)} ${r1(p[1]!)}`;
      return `M${xy(round[0]!.a)}` + round.map((c, k) => `C${xy(c.c1)} ${xy(c.c2)} ${xy(c.b)}L${xy(round[(k + 1) % n]!.a)}`).join('') + 'Z';
    })
    .join('');
}
