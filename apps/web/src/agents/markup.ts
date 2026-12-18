// Preview, export and the eraser share paths in the image's own pixels.
import { contrast } from '../shell/look-colours.ts';

export type Point = { x: number; y: number };
export type Tool = 'pen' | 'highlighter' | 'arrow' | 'rectangle' | 'ellipse' | 'text';
export type Mark = { tool: Tool; points: Point[]; color: string; width: number; text?: string };
export const textSize = (width: number) => width * 5.5;
const font = (width: number) => `600 ${textSize(width)}px 'Inter Variable', system-ui, sans-serif`;

/** Shift a label away from the edges and shrink it only if it cannot fit across the entire picture. */
export function placeText(ctx: CanvasRenderingContext2D, anchor: Point, text: string, color: string, size: number): Mark {
  const { width: w, height: h } = ctx.canvas;
  ctx.font = font(size);
  const length = ctx.measureText(text).width;
  const scale = Math.min(1, w / (length + 2 * size), h / (textSize(size) * 1.2 + size));
  const width = size * scale;
  const x = Math.max(width, Math.min(anchor.x, w - length * scale - width));
  const y = Math.max(width, Math.min(anchor.y, h - textSize(width) * 1.2));
  return { tool: 'text', color, width, points: [{ x, y }], text };
}

export function drawMark(ctx: CanvasRenderingContext2D, mark: Mark): void {
  render(ctx, mark);
}

export function hitMark(ctx: CanvasRenderingContext2D, mark: Mark, point: Point, tolerance: number): boolean {
  return render(ctx, mark, point, tolerance);
}

function render(ctx: CanvasRenderingContext2D, { tool, points, width, color, text }: Mark, probe?: Point, tolerance = 0): boolean {
  const start = points[0];
  if (!start || width <= 0) return false;
  const end = points.at(-1)!;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const paint = (filled = false) => {
    if (probe) {
      if (filled && ctx.isPointInPath(probe.x, probe.y)) return true;
      ctx.lineWidth = (filled ? 0 : ctx.lineWidth) + 2 * tolerance;
      return (!filled || tolerance > 0) && ctx.isPointInStroke(probe.x, probe.y);
    }
    if (filled) ctx.fill();
    else ctx.stroke();
    return false;
  };
  ctx.save();
  try {
    if (probe) ctx.resetTransform();
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath();
    switch (tool) {
      case 'pen':
      case 'highlighter': {
        if (tool === 'highlighter') {
          ctx.globalAlpha *= 0.38;
          ctx.lineWidth = width * 4;
        }
        if (!dx && !dy && points.every(p => p.x === start.x && p.y === start.y)) {
          ctx.arc(start.x, start.y, ctx.lineWidth / 2, 0, Math.PI * 2);
          return paint(true);
        }
        ctx.moveTo(start.x, start.y);
        for (let i = 1; i < points.length - 1; i++) {
          const p = points[i]!;
          const q = points[i + 1]!;
          ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
        }
        ctx.lineTo(end.x, end.y);
        return paint();
      }
      case 'arrow': {
        const length = Math.hypot(dx, dy);
        if (!length) return false;
        const head = Math.min(width * 5, length * 0.7);
        const x = dx / length * head;
        const y = dy / length * head;
        const base = { x: end.x - x, y: end.y - y };
        ctx.lineWidth = Math.min(width, length / 4);
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(base.x, base.y);
        if (paint()) return true;
        ctx.beginPath();
        ctx.moveTo(end.x, end.y);
        ctx.lineTo(base.x - y * 0.42, base.y + x * 0.42);
        ctx.lineTo(base.x + y * 0.42, base.y - x * 0.42);
        ctx.closePath();
        return paint(true);
      }
      case 'ellipse':
        ctx.ellipse(start.x + dx / 2, start.y + dy / 2, Math.abs(dx / 2), Math.abs(dy / 2), 0, 0, Math.PI * 2);
        return paint();
      case 'rectangle':
        ctx.rect(start.x, start.y, dx, dy);
        return paint();
      case 'text': {
        const size = textSize(width);
        ctx.font = font(width);
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        ctx.lineWidth = width * 0.7;
        ctx.strokeStyle = contrast(color, '#ffffff') >= 3 ? '#ffffff' : '#000000';
        let y = start.y;
        for (const line of (text ?? '').split('\n')) {
          if (probe) {
            const pad = tolerance + width / 2;
            if (line && probe.y >= y - pad && probe.y <= y + size + pad && probe.x >= start.x - pad && probe.x <= start.x + ctx.measureText(line).width + pad) return true;
          } else {
            ctx.strokeText(line, start.x, y);
            ctx.fillText(line, start.x, y);
          }
          y += size * 1.2;
        }
        return false;
      }
    }
  } finally {
    ctx.restore();
  }
}
