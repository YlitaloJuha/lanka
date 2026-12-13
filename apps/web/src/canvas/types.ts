import type { Node } from '@xyflow/react';
import type { NodeMap } from '@lanka/core';

/** A canvas node: Text Node or file node (same local state, different component). */
export type TextFlowNode = Node<{ node: NodeMap }, 'text' | 'file' | 'canvas'>;
/** `latch`: a moving note will be in it; `leaving`: the move leaves it with no notes (it goes). */
export type FrameFlowNode = Node<{ groupId: string; title: string; accent: string; latch?: true; leaving?: true }, 'frame'>;
export type FlowNode = TextFlowNode | FrameFlowNode;

export const FRAME_PREFIX = 'frame:';
export const frameId = (groupId: string) => FRAME_PREFIX + groupId;
export const isFrameId = (id: string) => id.startsWith(FRAME_PREFIX);
export const groupIdOf = (frame: string) => frame.slice(FRAME_PREFIX.length);
