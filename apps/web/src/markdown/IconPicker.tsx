// A flowchart shape's icon or picture, in its popover: search the icon packs, or pick a picture from the canvas's files
// (or upload one). Icons come from Lanka's packs (bundled and the team's), never from the web.

import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, Shapes, Upload, X } from 'lucide-react';
import { ICON_FORMS, isCanvasPicture, nodesMap, type DiagramEdit, type DiagramNode, type IconForm } from '@lanka/core';
import { CanvasContext } from '../editor/canvas-context.ts';
import { MarkdownActionsContext } from './actions.ts';
import { iconsFor } from './icons.ts';
import { useIconTiles } from '../shell/iconTiles.ts';
import { useDark } from '../shell/theme.ts';

const FORM_LABELS: Record<IconForm, string> = { square: 'Square', circle: 'Circle', rounded: 'Rounded' };
const PICTURE = /\.(png|jpe?g|webp|gif|svg)$/i;

interface Hit {
  name: string;
  pack: string;
}

/** Icons for plain words (the common ones before any), best first; `undefined` while it looks. */
function useIconSearch(q: string): Hit[] | undefined {
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    const words = q.trim();
    setBusy(true);
    let live = true;
    const t = setTimeout(() => {
      void fetch(`/api/icons/search?limit=40&q=${encodeURIComponent(words)}`)
        .then((r) => (r.ok ? (r.json() as Promise<{ icons: Hit[] }>) : { icons: [] }))
        .then((r) => live && setHits(r.icons))
        .catch(() => live && setHits([]))
        .finally(() => live && setBusy(false));
    }, words ? 160 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  return busy ? undefined : hits;
}

function IconSearch({ onPick }: { onPick(name: string): void }) {
  const [q, setQ] = useState('');
  const hits = useIconSearch(q);
  const [pics, setPics] = useState<Map<string, string>>(new Map());
  const [pointed, setPointed] = useState<Hit>();
  const grid = useRef<HTMLDivElement>(null);
  const tiles = useIconTiles();
  const dark = useDark();
  // One-colour icons as the shapes show them: dark on the light tile, else the text colour
  useEffect(() => {
    if (!hits?.length) return;
    let live = true;
    const colour = tiles === 'light' ? '#30343b' : grid.current ? getComputedStyle(grid.current).color : undefined;
    void iconsFor(
      hits.map((h) => h.name),
      colour,
    ).then((m) => live && setPics(m));
    return () => {
      live = false;
    };
  }, [hits, tiles, dark]);
  return (
    <div className="dg-icons">
      <input className="dg-input" autoFocus placeholder="Search: user, payment, queue…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search icons" />
      {hits === undefined ? (
        <p className="dg-hint">Looking…</p>
      ) : hits.length ? (
        <>
          <div ref={grid} className="dg-icon-grid is-icons" role="listbox" aria-label={q.trim() ? 'Icons' : 'Common icons'} onPointerLeave={() => setPointed(undefined)}>
            {hits.map((h) => (
              <button
                key={h.name}
                type="button"
                role="option"
                aria-selected={false}
                aria-label={`${h.name} · ${h.pack}`}
                className="dg-btn icon"
                title={`${h.name} · ${h.pack}`}
                onClick={() => onPick(h.name)}
                onPointerEnter={() => setPointed(h)}
                onFocus={() => setPointed(h)}
              >
                {pics.get(h.name) ? <img src={pics.get(h.name)} alt="" /> : <Shapes size={16} aria-hidden />}
              </button>
            ))}
          </div>
          <p className="dg-hint dg-icon-name">{pointed ? `${pointed.name} · ${pointed.pack}` : q.trim() ? 'Best first. Point at one for its name.' : 'Common icons. Type to search them all.'}</p>
        </>
      ) : (
        <p className="dg-hint">No icons for “{q.trim()}”. Try a plainer word, such as server, user, cloud or database.</p>
      )}
    </div>
  );
}

function PicturePick({ onPick }: { onPick(path: string): void }) {
  const canvas = useContext(CanvasContext);
  const assetUrl = useContext(MarkdownActionsContext)?.assetUrl;
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const files = useMemo(() => {
    const out = new Set<string>();
    nodesMap(canvas!.doc).forEach((n) => {
      const c = n.get('content');
      if (typeof c === 'string' && PICTURE.test(c) && isCanvasPicture(c)) out.add(c);
    });
    return [...out];
  }, [canvas]);
  return (
    <div className="dg-icons">
      {files.length > 0 && (
        <div className="dg-icon-grid" role="listbox" aria-label="Pictures on this canvas">
          {files.map((f) => (
            <button key={f} type="button" role="option" aria-selected={false} className="dg-btn icon" title={f.slice('files/'.length)} onClick={() => onPick(f)}>
              {assetUrl ? <img src={assetUrl(f)} alt="" /> : <ImageIcon size={16} aria-hidden />}
            </button>
          ))}
        </div>
      )}
      <button type="button" className="dg-btn" disabled={busy || !canvas || canvas.readOnly} onClick={() => input.current?.click()}>
        <Upload size={14} aria-hidden /> {busy ? 'Uploading…' : files.length ? 'Upload another' : 'Upload a picture'}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
        aria-label="Picture to upload"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file || !canvas) return;
          setBusy(true);
          void canvas
            .uploadImage(file)
            .then((path) => path && isCanvasPicture(path) && onPick(path))
            .finally(() => setBusy(false));
        }}
      />
      <p className="dg-hint">Small pictures work best: a logo or a screenshot of a screen.</p>
    </div>
  );
}

/** The shape's icon or picture, and ways to set one. Flowcharts only. */
export function IconRow({ node, act }: { node: DiagramNode; act(e: DiagramEdit, keepOpen?: boolean): void }) {
  const [open, setOpen] = useState<'icon' | 'picture'>();
  const canPicture = !!useContext(CanvasContext);
  const [pic, setPic] = useState<string>();
  const assetUrl = useContext(MarkdownActionsContext)?.assetUrl;
  const icon = node.icon;
  useEffect(() => {
    if (!icon) return;
    let live = true;
    void iconsFor([icon.name]).then((m) => live && setPic(m.get(icon.name)));
    return () => {
      live = false;
    };
  }, [icon]);

  const image = node.image;
  const form = icon?.form ?? image?.form;
  const setForm = (f?: IconForm) =>
    act(icon ? { op: 'icon', id: node.id, icon: icon.name, ...(f ? { form: f } : {}) } : { op: 'image', id: node.id, img: image!.path, ...(f ? { form: f } : {}) }, true);
  if (icon || image) {
    return (
      <div className="dg-asset">
        <span className="dg-asset-pic">{icon ? pic && <img src={pic} alt="" /> : assetUrl && <img src={assetUrl(image!.path)} alt="" />}</span>
        <span className="dg-asset-name" title={icon?.name ?? image!.path}>
          {icon?.name ?? image!.path.slice('files/'.length)}
        </span>
        <button type="button" className="dg-btn icon" title={icon ? 'Remove the icon' : 'Remove the picture'} onClick={() => act(icon ? { op: 'icon', id: node.id } : { op: 'image', id: node.id })}>
          <X size={14} aria-hidden />
        </button>
        <div className="dg-seg" role="radiogroup" aria-label={icon ? 'Icon background' : 'Picture frame'}>
          {([undefined, ...ICON_FORMS] as (IconForm | undefined)[]).map((f) => (
            <button key={f ?? 'none'} type="button" role="radio" aria-checked={form === f} className={`dg-btn ${form === f ? 'is-on' : ''}`} onClick={() => setForm(f)}>
              {f ? FORM_LABELS[f] : 'None'}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="dg-row">
        <button type="button" className={`dg-btn ${open === 'icon' ? 'is-on' : ''}`} aria-expanded={open === 'icon'} onClick={() => setOpen(open === 'icon' ? undefined : 'icon')}>
          <Shapes size={14} aria-hidden /> Icon
        </button>
        {canPicture && (
          <button type="button" className={`dg-btn ${open === 'picture' ? 'is-on' : ''}`} aria-expanded={open === 'picture'} onClick={() => setOpen(open === 'picture' ? undefined : 'picture')}>
            <ImageIcon size={14} aria-hidden /> Picture
          </button>
        )}
      </div>
      {open === 'icon' && <IconSearch onPick={(name) => act({ op: 'icon', id: node.id, icon: name, form: 'rounded' })} />}
      {open === 'picture' && <PicturePick onPick={(path) => act({ op: 'image', id: node.id, img: path, form: 'rounded' })} />}
    </>
  );
}
