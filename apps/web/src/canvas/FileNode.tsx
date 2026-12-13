import { memo, useCallback, useEffect, useState } from 'react';
import { NodeResizeControl, ResizeControlVariant, type NodeProps } from '@xyflow/react';
import { CloudDownload, Download, ExternalLink, File, Image, Maximize2, Minimize2, MoveHorizontal } from 'lucide-react';
import { MAX_NODE_WIDTH, MIN_NODE_WIDTH, type FileMeta } from '@lanka/core';
import { api } from '../api.ts';
import { useY } from '../collab.ts';
import { useCanvas } from '../editor/canvas-context.ts';
import { useNodeTrack } from '../tasks/StateMenu.tsx';
import type { TextFlowNode } from './types.ts';

type Kind = 'image' | 'video' | 'audio' | 'file';

function kindOf(meta: FileMeta): Kind {
  const mime = meta.mime ?? '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

const ICONS = { image: Image, video: File, audio: File, file: File };

const formatSize = (n?: number) =>
  n === undefined ? '' : n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`;

/**
 * A hosted canvas's file this engine hasn't got yet answers 503 while it comes from the host: `waiting` until it loads,
 * asking again less often each time; `src` changes per try so the browser asks again.
 */
function useArrivingFile(url: string | undefined) {
  const [tries, setTries] = useState(0);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    setTries(0);
    setWaiting(false);
  }, [url]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setTries((n) => n + 1), Math.min(2000 * 2 ** Math.min(tries, 4), 30_000));
    return () => clearTimeout(timer);
  }, [waiting, tries]);
  const onError = useCallback(() => {
    if (!url) return;
    void fetch(url, { method: 'HEAD', cache: 'no-store' }).then(
      (res) => setWaiting(res.status === 503),
      () => setWaiting(true),
    );
  }, [url]);
  const src = url && tries ? `${url}?try=${tries}` : url;
  return { src, waiting, onError, onLoad: () => setWaiting(false) };
}

/** File node: image, media player or a download card. */
export const FileNode = memo(function FileNode({ id, data, selected }: NodeProps<TextFlowNode>) {
  const { canvasId, readOnly, focus, enterFocus, exitFocus, toggleFocusFit, resizeNode } = useCanvas();
  const node = data.node;
  useY(node);
  const meta = (node.get('file') as FileMeta | undefined) ?? {};
  const content = node.get('content') as string | undefined;
  const kind = kindOf(meta);
  const Icon = ICONS[kind];
  const url = content ? api.fileUrl(canvasId, content) : undefined;
  const thumb = meta.thumbnailPath ? api.fileUrl(canvasId, meta.thumbnailPath) : undefined;
  const title = meta.fileName || 'File';
  const focused = focus?.id === id;
  const track = useNodeTrack(id, node, 'file');
  const aspect = meta.thumbnailAspectRatio;
  const picture = useArrivingFile(kind === 'image' ? (focused || !thumb ? url : thumb) : undefined);

  const head = (
    <header className="lk-node-head" ref={track.head}>
        <Icon size={13} className="lk-file-icon" />
        <span className="lk-node-title" title={title}>
          {title}
        </span>
        <span className="lk-node-tools nodrag">
          {track.tool}
          {url && (
            <a href={url} target="_blank" rel="noopener noreferrer" title="Open file" onClick={(e) => e.stopPropagation()}>
              <ExternalLink size={13} />
            </a>
          )}
          {focused && (
            <button title={focus.fit === 'width' ? 'Fit the whole note (W)' : 'Page width (W)'} aria-pressed={focus.fit === 'width'} onClick={toggleFocusFit}>
              <MoveHorizontal size={13} />
            </button>
          )}
          <button title={focused ? 'Leave focus (Esc)' : 'Focus (F)'} onClick={() => (focused ? exitFocus() : enterFocus(id))}>
            {focused ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </span>
        <span className="lk-node-meta nodrag">{track.meta}</span>
      </header>
  );

  return (
    <div className={`lk-node lk-file ${selected ? 'is-selected' : ''} ${focused ? 'is-focused' : ''} ${track.look ? `lk-tracked is-${track.look}` : ''}`} style={focused ? { maxHeight: focus!.maxHeight } : undefined}>
      {head}
      {track.menu}
      <div className={`lk-file-body ${focused ? 'nowheel' : ''}`}>
        {kind === 'image' && url && (
          <img
            src={picture.src}
            alt={meta.fileName ?? ''}
            draggable={false}
            style={aspect ? { aspectRatio: aspect } : undefined}
            hidden={picture.waiting}
            onError={picture.onError}
            onLoad={picture.onLoad}
          />
        )}
        {kind === 'image' && picture.waiting && (
          <div className="lk-file-waiting" role="status" style={aspect ? { aspectRatio: aspect } : undefined}>
            <CloudDownload size={20} strokeWidth={1.5} />
            <span>Fetching from the host…</span>
          </div>
        )}
        {kind === 'video' && url && <video src={url} controls preload="metadata" className="nodrag" />}
        {kind === 'audio' && url && <audio src={url} controls preload="metadata" className="nodrag" />}
        {kind === 'file' && (
          <div className="lk-file-card">
            <File size={28} strokeWidth={1.5} />
            <span>
              <strong>{meta.fileName}</strong>
              <span className="lk-muted">
                {(meta.fileType ?? '').toUpperCase()} · {formatSize(meta.fileSize)}
              </span>
            </span>
            {url && (
              <a className="btn small nodrag" href={url} download={meta.fileName} onClick={(e) => e.stopPropagation()}>
                <Download size={13} /> Download
              </a>
            )}
          </div>
        )}
      </div>
      {!readOnly && (
        <NodeResizeControl
          position="right"
          variant={ResizeControlVariant.Line}
          minWidth={MIN_NODE_WIDTH}
          maxWidth={MAX_NODE_WIDTH}
          className="lk-resize"
          onResizeEnd={(_e, p) => resizeNode(id, p.width)}
        />
      )}
    </div>
  );
});
