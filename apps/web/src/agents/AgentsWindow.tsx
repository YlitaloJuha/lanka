// The Assistant, floating over the open page: my chats, my watching agents' reports and earlier asks in a narrow list (its top:
// Filter, New chat); the open one beside it (or in its place, when the panel is narrow). The list is the only switcher; the
// chat in front is remembered in my own doc (front-chat.ts). It stays mounted while closed, so the selection bar's Ask can open
// it and the sidebar counts new answers.

/** The agent last written to, per browser. */
const AGENT_KEY = 'lanka.askAgent';

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Bot, ChevronUp, Minus, SquarePen, X } from 'lucide-react';
import type { AppUser, CanvasArea, MyAsk } from '@lanka/core';
import { InAssistant, useShell } from '../shell/context.tsx';
import { BadgeMark } from '../shell/BadgeMark.tsx';
import { modKey } from '../shell/PageHead.tsx';
import { SIZES } from '../shell/frame.ts';
import { ResizeHandle } from '../ui/ResizeHandle.tsx';
import { AgentChat } from './AgentChat.tsx';
import { ProviderLogo } from './ProviderLogo.tsx';
import { cliOf } from './RunPickers.tsx';
import { frontChat, setFrontChat } from './front-chat.ts';
import { announce } from '../ui/announce.ts';
import { AskList } from './AskList.tsx';
import { SessionsToggle } from './SessionsToggle.tsx';
import { asking, useAsking } from './asks.ts';
import { Listening, AskThread } from './AskThread.tsx';
import { useConnecting } from './connecting.ts';
import { StartSession } from './StartSession.tsx';
import { askState, useAsks } from './useAsks.ts';
import { unseen, useAgentChats } from './useAgentChats.ts';
import { api } from '../api.ts';
import { navigate } from '../router.ts';
import { isExpired, useAgents } from '../account/tokens.ts';
import { ReportView } from './ReportView.tsx';
import { useWatchAsk, takeReport, useReportRequest, useWatching } from './useReports.ts';
import { WatchDialog } from './WatchDialog.tsx';
import './conversation.css';
import './agents.css';
import { showTip } from '../onboarding/Tips.tsx';

const openProviders = () => navigate('/settings/ai');

interface Props {
  me: AppUser;
  onOpenCanvas(id: string, node?: string): void;
  onTokens(): void;
  projects?: { id: string; name: string }[];
  workspaceForCanvas?(id: string): string | undefined;
}

export function AgentsWindow({ me, onOpenCanvas, onTokens, projects = [], workspaceForCanvas }: Props) {
  const shell = useShell();
  const open = shell.assistantOpen;
  const compact = shell.frame.assistant === 'collapsed';
  useEffect(() => {
    if (open) showTip('agents');
  }, [open]);
  /** What the pane shows: `chat:<id>`, `report:<id>`, an earlier ask's thread id, or `none` (no agents yet). */
  const [shown, setShown] = useState<string>();
  const [filter, setFilter] = useState('');
  /** Narrow windows show the list or the pane; this says which. */
  const [inPane, setInPane] = useState(false);
  // Always loaded: the sidebar counts answers while the tab is closed
  const asks = useAsks(true);
  const chats = useAgentChats(true);
  const { agents } = useAgents(open || compact);
  const agent = agents?.find((t) => t.local) ?? agents?.find((t) => t.connect) ?? agents?.[0];
  const connecting = useConnecting(agent);
  // Always loaded too: unread reports count in the sidebar
  const watching = useWatching(true);
  const [watchDialog, setWatchDialog] = useState(false);
  // The canvas menu's Watch with an agent…, with that canvas's project
  const watchAsk = useWatchAsk();
  useEffect(() => {
    if (!watchAsk) return;
    shell.openAssistant();
    setWatchDialog(true);
  }, [watchAsk, shell.openAssistant]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The chat with an agent (the last one written to, else the first): made when there is none; `fresh`: New chat, in a tab of its own. */
  const startChat = useCallback(
    async (tokenId?: string, fresh = false) => {
      const list = agents ?? (await api.tokens().then((r) => r.tokens.filter((t) => !isExpired(t)), () => []));
      const pick = list.find((t) => t.id === tokenId) ?? list.find((t) => t.id === localStorage.getItem(AGENT_KEY)) ?? list.find((t) => t.local) ?? list[0];
      setInPane(true);
      if (!pick) {
        asking.takeQueued();
        return setShown('none');
      }
      localStorage.setItem(AGENT_KEY, pick.id);
      const { id } = await api.openAgentChat(pick.id, fresh);
      setFrontChat(id);
      setShown(`chat:${id}`);
      chats.reload();
    },
    [agents, chats],
  );

  // The selection bar's "Ask an agent about the selection": the chat, with that focus waiting in its composer
  const { compose } = useAsking();
  const { openAssistant } = shell;
  useEffect(() => {
    if (!compose) return;
    void startChat();
    openAssistant();
  }, [compose]); // eslint-disable-line react-hooks/exhaustive-deps

  // A notification opens its chat, report or ask here
  const reportRequest = useReportRequest();
  useEffect(() => {
    if (!reportRequest) return;
    const id = takeReport();
    if (!id) return;
    if (id.startsWith('ask:')) setShown(id.slice(4) || undefined);
    else if (id.startsWith('chat:')) setShown(id.length > 5 ? id : undefined);
    else setShown(`report:${id}`);
    setInPane(id !== 'ask:' && id !== 'chat:');
    openAssistant();
  }, [reportRequest, openAssistant]);

  const back = () => setInPane(false);
  const showArea = (t: MyAsk, area: CanvasArea) => {
    if (shell.ctx.canvas?.id !== t.canvasId) onOpenCanvas(t.canvasId);
    asking.show(t.canvasId, area);
  };
  const openCanvas = (id: string, node?: string) => {
    onOpenCanvas(id, node);
  };

  const listW = shell.frame.size.list;
  const answered = (asks.asks?.filter((t) => askState(t) === 'answered').length ?? 0) + (chats.chats?.filter((c) => !c.archivedAt && unseen(c)).length ?? 0);
  // Nothing picked: the chat last in front
  const openChatId = shown?.startsWith('chat:') ? shown.slice(5) : shown === undefined ? frontChat() : undefined;
  useEffect(() => {
    if (openChatId) setFrontChat(openChatId);
  }, [openChatId]);
  useEffect(() => {
    const list = chats.chats;
    const front = frontChat();
    if (list && front && !list.some((c) => c.id === front)) setFrontChat(undefined);
  }, [chats.chats]);
  // Connect AI has just found an agent: the not-connected notice gives way to the chat at once
  useEffect(() => {
    if (shown === 'none' && agent) void startChat(agent.id);
  }, [shown, agent?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Archiving a chat keeps it under Archived chats; the list shows. */
  const archiveChat = async (id: string) => {
    const c = chats.chats?.find((x) => x.id === id);
    if (frontChat() === id) setFrontChat(undefined);
    if (id === openChatId) setShown(undefined);
    if (c && !c.archivedAt) {
      await api.archiveAgentChat(id).catch(() => {});
      announce(c.count ? 'Chat archived' : 'Chat closed');
    }
    chats.reload();
  };
  /** Switching agents starts a new chat. Keep the old one if it has messages or an unsent draft. */
  const pickAgent = async (tokenId: string, from: string, wasEmpty: boolean) => {
    await startChat(tokenId, true);
    if (wasEmpty) await archiveChat(from);
  };
  const openChatSummary = openChatId ? chats.chats?.find((c) => c.id === openChatId) : undefined;
  const openAsk = shown && !shown.includes(':') && shown !== 'none' ? asks.asks?.find((t) => t.id === shown) : undefined;
  const openReport = shown?.startsWith('report:') ? watching.reports?.find((r) => r.id === shown.slice(7)) : undefined;
  const projectNames = (ids: string[]) => ids.map((id) => projects.find((p) => p.id === id)?.name ?? 'a project').join(', ');

  let content;
  if (openChatId) {
    const tokenId = openChatSummary?.tokenId;
    content = (
      <AgentChat
        key={openChatId}
        onOpenCanvas={openCanvas}
        chatId={openChatId}
        visible={open}
        me={me}
        agent={agents?.find((a) => a.id === tokenId)}
        canvas={shell.ctx.canvas}
        workspace={shell.ctx.canvas && workspaceForCanvas?.(shell.ctx.canvas.id)}
        onBack={back}
        onCurrent={() => void startChat(tokenId)}
        onConnect={openProviders}
        agents={agents}
        onPickAgent={(id, hasDraft) => pickAgent(id, openChatId, !hasDraft && openChatSummary?.count === 0)}
      />
    );
  } else if (openReport) {
    content = (
      <ReportView
        key={openReport.id}
        report={openReport}
        sub={watching.subs?.find((s) => s.id === openReport.subId)}
        projectNames={projectNames}
        onBack={back}
        onOpenCanvas={openCanvas}
        onAsk={() => void startChat()}
        reload={() => void watching.reload()}
      />
    );
  } else if (openAsk) {
    content = (
      <AskThread
        key={openAsk.id}
        ask={openAsk}
        me={me}
        agent={agents?.find((a) => a.id === openAsk.ask.tokenId)}
        reload={() => void asks.reload()}
        onBack={back}
        onOpenCanvas={onOpenCanvas}
        onShowArea={showArea}
        canvasOpen={shell.ctx.canvas?.id === openAsk.canvasId}
      />
    );
  } else if (shown === 'none' || (agents && !agent)) {
    content = (
      <div className="msgs-empty">
        <span className="msgs-logos">
          <ProviderLogo cli="claude" size={32} />
          <ProviderLogo cli="codex" size={32} />
        </span>
        <b>The assistant isn’t connected yet</b>
        <p>Connect Claude Code or Codex CLI, then chat with the assistant here. Any MCP client works too, with an API token.</p>
        <div className="msgs-empty-actions">
          <button className="btn primary" onClick={openProviders}>
            Connect AI…
          </button>
          <button className="btn" onClick={onTokens}>
            API tokens…
          </button>
        </div>
      </div>
    );
  } else {
    content = agent?.listening || agent?.ready ? (
      <div className="msgs-empty">
        <ProviderLogo cli={cliOf(agent?.name)} size={48} />
        <b>How can I help?</b>
        <div className="msgs-empty-actions">
          <button data-intent="create" className="btn primary" onClick={() => void startChat()}>
            <SquarePen size={14} /> New chat
          </button>
        </div>
      </div>
    ) : connecting ? (
      <div className="msgs-empty">
        <ProviderLogo cli={cliOf(agent?.name)} size={48} />
        <Listening agent={agent} />
      </div>
    ) : (
      <div className="msgs-empty">
        <ProviderLogo cli={cliOf(agent?.name)} size={48} />
        <b>No open session</b>
        <p>Start a terminal session to get answers here.</p>
        <div className="msgs-empty-actions">
          <StartSession />
        </div>
      </div>
    );
  }

  const label = openChatSummary?.title || openReport?.title || openAsk?.canvasTitle || 'AI chat';
  const close = () => {
    shell.closeAssistant();
    shell.focusMain();
  };
  const collapsed = !!shell.frame.sessionsCollapsed;
  const newChat = (
    <button type="button" className="icon chat-new" data-intent="create" title="New chat" aria-label="New chat" onClick={() => void startChat(undefined, true)}>
      <SquarePen size={15} aria-hidden />
    </button>
  );
  const closeButton = (
    <button type="button" className="icon" aria-label="Close the Assistant" title={`Close the Assistant (${modKey}J)`} onClick={close}><X size={15} aria-hidden /></button>
  );
  return (
    <InAssistant badge={answered + watching.unread}>
      {compact && (
        <div className="chat-compact">
          <button type="button" className="chat-expand" aria-label="Expand AI chat" title={`${label} · Expand AI chat (${modKey}J)`} onClick={() => shell.openAssistant(true)}>
            {openChatSummary?.waiting && !agents?.find((a) => a.id === openChatSummary.tokenId)?.trouble ? <span className="chat-ring" role="status" aria-label="Waiting for an answer" /> : <Bot size={16} aria-hidden />}
            <span className="chat-compact-title">{label}</span>
            <BadgeMark badge={answered + watching.unread} />
            <ChevronUp size={15} aria-hidden />
          </button>
          {closeButton}
        </div>
      )}
      <div className={`msgs${inPane ? ' has-pane' : ''}${collapsed ? ' sessions-collapsed' : ''}`} style={{ '--msgs-list-w': `${listW}px` } as CSSProperties}>
        <div className="msgs-in">
          <div className="chat-window-controls">
            {collapsed && (openChatId || openReport || openAsk) && newChat}
            <button type="button" className="icon chat-collapse" aria-label="Collapse AI chat" title="Collapse AI chat" onClick={shell.collapseAssistant}>
              <Minus size={16} aria-hidden />
            </button>
            {closeButton}
          </div>
          <SessionsToggle collapsed={collapsed} onToggle={shell.toggleSessions} chats={chats.chats} agents={agents} current={openChatId} reload={chats.reload} />
          <div className="msgs-list" id="assistant-sessions">
            <AskList
              chats={chats.chats}
              workspaceForCanvas={workspaceForCanvas}
              onChat={(tokenId) => void startChat(tokenId)}
              asks={asks.asks}
              agents={agents}
              watching={watching}
              selected={shown ?? (openChatId ? `chat:${openChatId}` : undefined)}
              filter={filter}
              onFilter={setFilter}
              onSelect={(id) => {
                setShown(id);
                setInPane(true);
              }}
              onNew={openProviders}
              newChat={newChat}
              onArchive={(id) => void archiveChat(id)}
              error={asks.error}
            />
            <ResizeHandle edge="right" width={listW} {...SIZES.list} onWidth={(w) => shell.setSize('list', w)} />
          </div>
          <div className="msgs-pane">{content}</div>
        </div>
      </div>
      {watchDialog && watching.subs && (
        <WatchDialog
          {...(watchAsk?.project ? { project: watchAsk.project } : {})}
          subs={watching.subs}
          allowed={watching.allowed}
          onClose={() => setWatchDialog(false)}
          onChanged={() => void watching.reload()}
          onTokens={onTokens}
          onSetup={() => {
            setWatchDialog(false);
            openProviders();
          }}
        />
      )}
    </InAssistant>
  );
}
