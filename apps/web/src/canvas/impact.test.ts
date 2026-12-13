import { expect, it } from 'vitest';
import { linkKey, relate } from '@lanka/core';
import { traceGraph } from './impact.ts';

it('draws both branches into a shared decision, without loops, duplicate wires or unrelated parents', () => {
  const task = (nodeId: string, blockedBy: string[], key = '') => ({ nodeId, label: nodeId, key, canvasId: 'local', blockedBy });
  const root = task('A', ['Release']);
  const tasks = [root, task('B', ['A']), task('C', ['A']), task('Release', ['B', 'C'], '1:X'), task('Release', ['C', '#X'], '1:Y'), { ...task('Other', []), parent: 'A' }];
  const graph = traceGraph({ canvasId: 'local', items: tasks, relations: relate(tasks) }, root);
  expect(graph.steps.map((s) => s.depth)).toEqual([1, 1, 2, 2]);
  expect(graph.edges).toEqual([
    { from: 'A', to: 'B', depth: 1 }, { from: 'A', to: 'C', depth: 1 },
    { from: 'B', to: 'Release', depth: 2 }, { from: 'C', to: 'Release', depth: 2 },
  ]);
});

it('keeps the original source across canvases and only connects local notes', () => {
  const root = { canvasId: 'remote', nodeId: 'A', key: '', label: 'Clearance' };
  const mid = { canvasId: 'local', nodeId: 'B', key: '', label: 'Board', blockedBy: ['A'] };
  const end = { canvasId: 'local', nodeId: 'C', key: '', label: 'Assembly', blockedBy: ['B'] };
  const items = [mid, end, root];
  const graph = traceGraph({ canvasId: 'local', items, relations: relate(items), project: [root, { ...end, blockerKeys: [linkKey(root)] }] }, root);
  expect(graph.steps.map((s) => s.item.nodeId)).toEqual(['B', 'C']);
  expect(graph.edges).toEqual([{ from: 'B', to: 'C', depth: 2 }]);
});
