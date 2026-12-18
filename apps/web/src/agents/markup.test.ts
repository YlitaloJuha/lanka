import { describe, expect, it, vi } from 'vitest';
import { drawMark, hitMark, placeText, textSize, type Mark } from './markup.ts';

const defaults: Mark = { tool: 'pen', points: [], color: '#ffffff', width: 4 };

function context() {
  const ctx = {
    canvas: { width: 120, height: 80 },
    save: vi.fn(), restore: vi.fn(), resetTransform: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), arc: vi.fn(), ellipse: vi.fn(), rect: vi.fn(), isPointInStroke: vi.fn(),
    strokeText: vi.fn(), fillText: vi.fn(), measureText: (s: string) => ({ width: s.length * 12 }), globalAlpha: 1, lineWidth: 1, strokeStyle: '',
  };
  return ctx as typeof ctx & CanvasRenderingContext2D;
}

function render(mark: Partial<Mark>) {
  const ctx = context();
  drawMark(ctx, { ...defaults, ...mark });
  return ctx;
}

describe('marking up a picture in the composer', () => {
  it('draws a tap as a dot and a curved highlight as a single translucent stroke', () => {
    const start = { x: 10, y: 30 };
    const dot = render({ points: [start, start] });
    expect(dot.arc).toHaveBeenCalledWith(10, 30, 2, 0, 2 * Math.PI);
    expect(dot.fill).toHaveBeenCalledOnce();
    const stroke = render({ tool: 'highlighter', points: [start, { x: 20, y: 10 }, { x: 30, y: 20 }] });
    expect(stroke.moveTo).toHaveBeenCalledWith(10, 30);
    expect(stroke.quadraticCurveTo).toHaveBeenCalledWith(20, 10, 25, 15);
    expect(stroke.lineTo).toHaveBeenCalledWith(30, 20);
    expect(stroke.stroke).toHaveBeenCalledOnce();
    expect(stroke.globalAlpha).toBeLessThan(1);
    expect(stroke.lineWidth).toBeGreaterThan(4);
    expect(stroke.restore).toHaveBeenCalledOnce();
  });

  it('fits a filled arrowhead between the endpoints even on short vertical drags', () => {
    const tip = { x: 3, y: 8 };
    const ctx = render({ tool: 'arrow', points: [{ x: 3, y: 10 }, tip] });
    expect(ctx.fill).toHaveBeenCalledOnce();
    expect(ctx.moveTo).toHaveBeenCalledWith(3, 8);
    const wings = ctx.lineTo.mock.calls.slice(-2);
    expect(wings.every(([x, y]) => Number.isFinite(x) && y > 8 && y < 10)).toBe(true);
    expect((wings[0]![0] - 3) * (wings[1]![0] - 3)).toBeLessThan(0);
    expect(render({ tool: 'arrow', points: [tip, tip] }).fill).not.toHaveBeenCalled();
  });

  it('keeps the ellipse within its box when dragged up and left', () => {
    const ctx = render({ tool: 'ellipse', points: [{ x: 90, y: 50 }, { x: 10, y: 20 }] });
    expect(ctx.ellipse).toHaveBeenCalledWith(50, 35, 40, 15, 0, 0, Math.PI * 2);
  });

  it('keeps text placed at the bottom right inside the image', () => {
    const nearEdge = { x: 118, y: 79 };
    const label = placeText(context(), nearEdge, 'Hello', '#ffffff', 4);
    expect(label.points[0]!.x).toBe(56);
    expect(label.points[0]!.y).toBeLessThan(80 - textSize(4));
    expect(placeText(context(), nearEdge, 'Longer than this image', '#ffffff', 4).width).toBeLessThan(4);
  });

  it('anchors multiline text to its placement and draws a contrasting outline', () => {
    const text: Mark = { ...defaults, tool: 'text', points: [{ x: 4, y: 6 }], text: 'Item\ntwo' };
    const light = render(text);
    expect(light.fillText.mock.calls).toEqual([['Item', 4, 6], ['two', 4, 6 + textSize(4) * 1.2]]);
    expect(light.strokeText.mock.calls).toEqual(light.fillText.mock.calls);
    expect(light.strokeStyle).not.toBe(render({ ...text, color: '#000000' }).strokeStyle);
    expect(hitMark(context(), text, { x: 49, y: 10 }, 0)).toBe(true);
    expect(hitMark(context(), text, { x: 49, y: 40 }, 0)).toBe(false);
    expect(hitMark(context(), text, { x: 49, y: 40 }, 8)).toBe(true);
  });

  it('tests the same rectangle outline with tolerance on both sides, without painting', () => {
    const rectangle: Mark = { ...defaults, tool: 'rectangle', points: [{ x: 1, y: 2 }, { x: 20, y: 30 }] };
    const probe = context();
    probe.isPointInStroke.mockReturnValue(true);
    expect(hitMark(probe, rectangle, { x: 6, y: 3 }, 3)).toBe(true);
    expect(probe.rect.mock.calls).toEqual(render(rectangle).rect.mock.calls);
    expect(probe.lineWidth).toBe(10);
    expect(probe.stroke).not.toHaveBeenCalled();
    expect(probe.fill).not.toHaveBeenCalled();
  });
});
