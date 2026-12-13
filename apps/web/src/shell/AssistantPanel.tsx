// The bottom Assistant panel: a solid island under the page, the page's width, resizable in height, with no header of its own.
// The Assistant (agents/AgentsWindow.tsx) fills it through `InAssistant`, its new-chat and close buttons beside the chat
// list's filter; ⌘J toggles it.

import { ResizeHandle } from '../ui/ResizeHandle.tsx';
import { useShell } from './context.tsx';
import { SIZES } from './frame.ts';

export function AssistantPanel() {
  const shell = useShell();
  const h = shell.frame.size.assistant;
  return (
    <aside className="assistant" data-panel="assistant" aria-label="Assistant" tabIndex={-1} style={{ height: h }}>
      <ResizeHandle edge="top" width={h} {...SIZES.assistant} onWidth={(v) => shell.setSize('assistant', v)} />
      <section className="assistant-in" aria-label="Assistant">
        <div className="assistant-body" ref={shell.slotRef('assistant')} />
      </section>
    </aside>
  );
}
