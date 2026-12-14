import { memo, useCallback, useContext, useMemo, type ComponentProps, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import type { Element, ElementContent } from 'hast';
import { MENTION, drawnDiagram, type DiagramBlock, type DiagramEdit } from '@lanka/core';
import {
  CircleCheck,
  CircleQuestionMark,
  ClipboardList,
  Flame,
  Info,
  MessageSquareWarning,
  OctagonX,
  Pencil,
  Quote,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { MarkdownActionsContext } from './actions.ts';
import { DiagramContext } from './diagram-context.ts';
import { remarkCallouts, type CalloutKind } from './callouts.ts';
import { MermaidBlock } from './Mermaid.tsx';
import { remarkNoIndentedCode } from './plugins.ts';
import { REPO_BARE_ATTR, REPO_REF_ATTR, remarkRepoLinks } from './repoLinks.ts';
import { RepoChip, useRepoContext } from '../ui/RepoChip.tsx';
import './markdown.css';

const ICONS: Record<CalloutKind, LucideIcon> = {
  note: Pencil,
  tip: Flame,
  important: MessageSquareWarning,
  warning: TriangleAlert,
  caution: OctagonX,
  info: Info,
  success: CircleCheck,
  question: CircleQuestionMark,
  example: ClipboardList,
  quote: Quote,
};

const basePlugins = [remarkGfm, remarkNoIndentedCode, remarkCallouts, remarkBreaks];

const textOf = (nodes: ElementContent[]): string =>
  nodes.map((n) => (n.type === 'text' ? n.value : n.type === 'element' ? textOf(n.children) : '')).join('');

function Pre({ node, children, ...rest }: ComponentProps<'pre'> & { node?: Element }) {
  const diagrams = useContext(DiagramContext);
  const code = node?.children[0];
  if (code?.type === 'element' && code.tagName === 'code') {
    const classes = (code.properties.className as string[] | undefined) ?? [];
    if (classes.includes('language-mermaid')) {
      const text = textOf(code.children).replace(/\n$/, '');
      // Lanka draws flowcharts and sequence diagrams: any other Mermaid type stays its text
      if (!drawnDiagram(text))
        return (
          <div className="md-mermaid-text">
            <pre {...rest}>{children}</pre>
            <p className="md-mermaid-note">Lanka draws flowcharts and sequence diagrams, so this diagram shows as text.</p>
          </div>
        );
      const found = node?.position ? diagrams?.diagrams.get(node.position.start.line) : undefined;
      return <EditableMermaid code={text} block={diagrams?.editable ? found : undefined} place={found && diagrams?.place?.(found)} />;
    }
  }
  return <pre {...rest}>{children}</pre>;
}

function EditableMermaid({ code, block, place }: { code: string; block?: DiagramBlock; place?: { nodeId: string; no: number } }) {
  const ctx = useContext(DiagramContext);
  const diagram = useMemo(
    () => (block && ctx ? { block, apply: (edit: DiagramEdit) => ctx.apply(block, edit) } : undefined),
    [block, ctx],
  );
  return <MermaidBlock code={code} diagram={diagram} place={place} />;
}

/** A flowchart in a page the live editor shows, found by its first line in the page as written (`line`, 0-based). */
export function NoteEmbed({ code, line }: { code: string; line: number }) {
  const diagrams = useContext(DiagramContext);
  const found = diagrams ? [...diagrams.diagrams.values()].find((b) => b.start === line) : undefined;
  return (
    <div className="md">
      <EditableMermaid code={code} block={diagrams?.editable ? found : undefined} place={found && diagrams?.place?.(found)} />
    </div>
  );
}

function Callout({ node, children, className }: { node?: Element; children?: ReactNode; className?: string }) {
  const kind = (node?.properties.dataKind as CalloutKind | undefined) ?? 'note';
  const Icon = ICONS[kind] ?? Pencil;
  return (
    <aside className={className} data-kind={kind}>
      <Icon className="callout-icon" size={15} strokeWidth={2} aria-hidden />
      {children}
    </aside>
  );
}

/** `[@Name](#@<id>)`: a mention chip. */
export const MENTION_HREF = '#@';

/** Stored mention tokens as `[@Name](#@<id>)` links, which render as chips. */
export const mentionsToMarkdown = (text: string) => text.replace(new RegExp(MENTION.source, 'g'), (_, name: string, id: string) => `[@${name}](${MENTION_HREF}${encodeURIComponent(id)})`);

function Link({ node: _node, href, ...props }: ComponentProps<'a'> & { node?: Element }) {
  if (href?.startsWith(MENTION_HREF)) return <span className="md-mention">{props.children}</span>;
  const refKey = (props as Record<string, unknown>)[REPO_REF_ATTR];
  if (href && typeof refKey === 'string') {
    return (
      <RepoChip href={href} refKey={refKey} bare={(props as Record<string, unknown>)[REPO_BARE_ATTR] === '1'} className={props.className}>
        {props.children}
      </RepoChip>
    );
  }
  return <a {...props} href={href} target="_blank" rel="noopener noreferrer" />;
}

const containsImage = (node: ElementContent): boolean => node.type === 'element' && (node.tagName === 'img' || node.children.some(containsImage));

// Keep a linked image's destination alongside the preview, outside the button.
function PreviewLink({ node, children, ...props }: ComponentProps<typeof Link>) {
  if (!node?.children.some(containsImage)) return <Link {...props}>{children}</Link>;
  return <>{children}{props.href && <> <Link {...props}>Source</Link></>}</>;
}

const components: Components = {
  a: Link,
  pre: Pre,
  aside: Callout,
};

const RELATIVE = /^(?![a-z][a-z0-9+.-]*:|\/|#)/i;
/** A picture on another site, fetched by Lanka's server (`/api/image`): the site never sees who reads the note. */
const throughLanka = (url: string) => {
  if (!/^https?:\/\//i.test(url)) return url;
  try {
    return new URL(url).origin === globalThis.location?.origin ? url : `/api/image?u=${encodeURIComponent(url)}`;
  } catch {
    return url;
  }
};

/** Markdown drawn for reading: comments, chat, reports. Raw HTML is not rendered. Notes are drawn by their editor (editor/live.ts). */
export const Markdown = memo(function Markdown({ source, image }: { source: string; image?: Components['img'] }) {
  const repoLink = useRepoContext()?.link;
  const plugins = useMemo(() => [...basePlugins, ...(repoLink ? [[remarkRepoLinks, repoLink] as const] : [])], [repoLink]);
  const actions = useContext(MarkdownActionsContext);
  // Relative image paths point into the canvas folder, e.g. ![](files/photo.png); other sites' pictures come through Lanka
  const urlTransform = useCallback(
    (url: string, key: string) =>
      key !== 'src' ? defaultUrlTransform(url) : actions?.assetUrl && RELATIVE.test(url) ? actions.assetUrl(url.replace(/^\.\//, '')) : throughLanka(defaultUrlTransform(url)),
    [actions],
  );
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={plugins as never} components={image ? { ...components, img: image, a: PreviewLink } : components} urlTransform={urlTransform}>
        {source}
      </ReactMarkdown>
    </div>
  );
});
