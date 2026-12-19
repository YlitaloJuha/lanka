import { describe, expect, it } from 'vitest';
import { CANVAS_TEMPLATES, templateContent, templatePreview } from './canvas-templates.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';
import { decodeManifest, splitPages } from './format.ts';
import { itemsOf } from '../tracking/track.ts';
import { splitTrackLines, trackShapes } from '../diagrams/track-lines.ts';

const NOW = new Date('2026-10-26T12:00:00Z');

describe('built-in canvas templates', () => {
  it.each(CANVAS_TEMPLATES.map((t) => [t.id, t] as const))('%s lays out cleanly, with diagrams Lanka reads', (_id, t) => {
    const content = templateContent(t, 'Checkout v2', NOW);
    expect(content.blocks.length).toBeGreaterThan(4);
    expect(content.groups.length).toBeGreaterThan(2);
    for (const g of content.groups) expect(g.memberIDs.every((m) => content.blocks.some((b) => b.id === m))).toBe(true);
    // Its first note carries the canvas's name
    expect(content.blocks.some((b) => b.text?.title === 'Checkout v2' && content.bodies[b.id]!.startsWith('# Checkout v2'))).toBe(true);
    const doc = { manifest: { ...decodeManifest({ title: 'T' }), blocks: content.blocks, groups: content.groups }, bodies: content.bodies };
    const items = itemsOf(doc);
    expect(items.filter((i) => i.missing)).toEqual([]);
    // Nobody's, nothing under way; only the release plan's milestones carry dates
    expect(items.filter((i) => i.owner || i.state === 'done' || i.state === 'in-progress' || (i.due && t.id !== 'release-plan'))).toEqual([]);
    for (const body of Object.values(content.bodies)) {
      for (const page of splitPages(body)) {
        // Flowcharts only, each one Lanka edits
        for (const block of findDiagramBlocks(page).filter((b) => b.kind === 'mermaid')) expect(trackShapes(splitTrackLines(block.body).code)).toBeDefined();
      }
    }
  });

  it('welcomes people with the bike share pilot and editable ride steps', () => {
    const template = CANVAS_TEMPLATES.find((t) => t.id === 'welcome')!;
    const content = templateContent(template, 'My first project', NOW);
    const body = Object.values(content.bodies).join('\n');
    expect(body).toContain('100 e-bikes');
    expect(body).toContain('](/riverfront.svg)');
    expect(body).toContain('| University | 4 | 40 |');
    expect(body).toContain('Ready #20B486');
    expect(body).not.toMatch(/frost|snooze/i);
    const items = itemsOf({ manifest: { ...decodeManifest({ title: 'My first project' }), blocks: content.blocks, groups: content.groups }, bodies: content.bodies });
    expect(items.find((i) => i.shape?.id === 'End')).toMatchObject({ label: 'End trip', state: 'planned' });
  });

  it('opens a new feature spec in two rows of paired frames', () => {
    const content = templateContent(CANVAS_TEMPLATES.find((t) => t.id === 'feature-spec')!, 'F', NOW);
    const plan = templatePreview(content);
    const [why, design, checks, planFrame] = plan.frames;
    expect(design!.y).toBe(why!.y);
    expect(planFrame!.y).toBe(checks!.y);
    expect(design!.x).toBe(planFrame!.x);
    expect(plan.w).toBeGreaterThan(plan.h);
    const items = itemsOf({ manifest: { ...decodeManifest({ title: 'F' }), blocks: content.blocks, groups: content.groups }, bodies: content.bodies });
    expect(items.find((i) => i.shape?.id === 'Push')?.blockedBy).toEqual(['#Forecast']);
  });

  it('connects mechanical design to the board and fit check without assuming any tests passed', () => {
    const template = CANVAS_TEMPLATES.find((t) => t.id === 'engineering-review');
    expect(template).toBeDefined();
    const content = templateContent(template!, 'Field station', NOW);
    const items = itemsOf({ manifest: { ...decodeManifest({ title: 'Field station' }), blocks: content.blocks, groups: content.groups }, bodies: content.bodies });
    expect(items.find((i) => i.shape?.id === 'Board')?.blockedBy).toEqual(['#Case']);
    expect(items.find((i) => i.shape?.id === 'Fit')?.blockedBy).toEqual(['#Board']);
    const body = Object.values(content.bodies).join('\n');
    expect(body).toContain('## Evidence');
    expect(body.match(/^- \[ \]/gm)).toHaveLength(4);
    expect(body).not.toMatch(/^- \[x\]/im);
  });

  it('dates the release plan from today', () => {
    const content = templateContent(CANVAS_TEMPLATES.find((t) => t.id === 'release-plan')!, 'Q4', NOW);
    const doc = { manifest: { ...decodeManifest({ title: 'T' }), blocks: content.blocks, groups: content.groups }, bodies: content.bodies };
    expect(itemsOf(doc).find((i) => i.label === 'Build')).toMatchObject({ state: 'planned', start: '2026-10-26', due: '2026-11-08' });
    expect(itemsOf(doc).find((i) => i.label === 'Release')).toMatchObject({ due: '2026-11-16' });
  });

  it('draws a preview: notes and frames from the origin, with diagrams and tracked notes marked', () => {
    const content = templateContent(CANVAS_TEMPLATES.find((t) => t.id === 'decision-record')!, 'D', NOW);
    const p = templatePreview(content);
    expect(p.notes.length).toBe(content.blocks.length);
    expect(Math.min(...[...p.notes, ...p.frames].map((r) => r.x))).toBe(0);
    expect(Math.min(...[...p.notes, ...p.frames].map((r) => r.y))).toBe(0);
    expect(Math.max(...[...p.notes, ...p.frames].map((r) => r.x + r.w))).toBe(p.w);
    expect(p.notes.filter((n) => n.tracked).length).toBe(3);
    expect(p.frames.map((f) => f.accent)).toEqual(['3b82f6', '8b5cf6', '22c55e']);
    expect(templatePreview(templateContent(CANVAS_TEMPLATES.find((t) => t.id === 'feature-spec')!, 'F', NOW)).notes.some((n) => n.kind === 'diagram')).toBe(true);
    expect(templatePreview({ blocks: [], groups: [], bodies: {} })).toEqual({ w: 0, h: 0, notes: [], frames: [] });
  });
});
