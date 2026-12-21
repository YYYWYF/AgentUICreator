'use client';

import { useAui, useAuiState, useScrollLock, useThreadViewportStore } from '@assistant-ui/react';
import {
  ConversationComposerGuardContext,
  useConversationCommandDecisions,
} from '@za38.03/agent-ui-runtime/plugin-api';
import { ChevronRightIcon } from 'lucide-react';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { formatPresentationMessage, useLocale } from '../../../../../locale.js';
import { useConversation, type ConversationMessageView } from '../../../../../public.js';
import type { ConversationSurfacePluginProps } from '../conversation-surface.js';
import { MessageIdentityContext } from '../message-identity.js';
import { ThreadComponentsContext } from './thread-context.js';
import { projectTurnContent, type TurnPresentation } from './turn-content.js';

export const CollapseOnFinishContext = createContext<{
  renderCollapseTrigger: ConversationSurfacePluginProps['renderCollapseTrigger'];
} | null>(null);
const TurnContext = createContext<{
  plans: ReadonlyMap<string, TurnPresentation>;
  expanded: ReadonlySet<string>;
  toggle: (key: string) => void;
} | null>(null);

// 最终正文只需要在首个非空片段出现时更新布局，后续增量由正文组件自己渲染。
function sameStreamingAnswer(previous: ConversationMessageView, current: ConversationMessageView) {
  return (
    previous.id === current.id &&
    previous.status?.type === current.status?.type &&
    previous.speaker === current.speaker &&
    previous.content.length === current.content.length &&
    current.content.every((part, index) => {
      const old = previous.content[index];
      return old === part || (part.type === 'text' && old?.type === 'text' && !!part.text.trim() === !!old.text.trim());
    })
  );
}

function selectTurnMessages() {
  let previous: readonly ConversationMessageView[] = [];
  return (messages: readonly ConversationMessageView[], running: boolean, blocked: boolean) => {
    if (!running && !blocked) {
      previous = messages;
      return previous;
    }
    const tail = messages.at(-1);
    if (!blocked && tail?.role === 'assistant' && tail.metadata.custom.phase === 'final_answer') {
      if (
        previous.length !== messages.length ||
        previous.some((message, index) => {
          if (index !== messages.length - 1) return message !== messages[index];
          return message.metadata.custom.phase !== 'final_answer' || !sameStreamingAnswer(message, tail);
        })
      )
        previous = messages;
      return previous;
    }
    // 无标记的进行中轮次、待处理交互和历史加载仍沿用原来的完成时机。
    let end = messages.length - 1;
    while (end > 0 && messages[end]?.role !== 'user') end--;
    if (end < 0) end = 0;
    if (previous.length !== end || previous.some((message, i) => message !== messages[i])) {
      previous = messages.slice(0, end);
    }
    return previous;
  };
}

export function TurnCollapseProvider({ children }: { children: ReactNode }) {
  const viewport = useThreadViewportStore();
  const aui = useAui();
  const guard = useContext(ConversationComposerGuardContext);
  const awaiting = useSyncExternalStore(guard.subscribe, guard.getSnapshot, guard.getSnapshot).awaitingReply;
  const running = useAuiState((s) => s.thread.isRunning);
  const tools = useAuiState((s) => s.tools.toolUIs);
  const pending = useConversationCommandDecisions();
  const identity = useContext(MessageIdentityContext);
  const { ThinkingIndicator, reasoningVisible } = useContext(ThreadComponentsContext);
  const select = useMemo(selectTurnMessages, []);
  const views = useConversation((s) => select(s.thread.messages, s.thread.isRunning, awaiting || s.thread.isLoading));
  const lastId = useAuiState((s) => s.thread.messages.at(-1)?.id);
  const tail = views.at(-1);
  const liveAnswerId =
    running && tail?.metadata.custom.phase === 'final_answer' && tail.id === lastId ? lastId : undefined;
  const plans = useMemo(
    () =>
      projectTurnContent(
        aui.thread.getState().messages,
        views,
        tools,
        pending,
        identity ? identity.fallback : undefined,
        !ThinkingIndicator || reasoningVisible !== false,
        liveAnswerId,
      ),
    [aui, views, tools, pending, identity, ThinkingIndicator, reasoningVisible, liveAnswerId],
  );
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const activeRun = useRef<{ checkedKey?: string } | null>(null);
  useLayoutEffect(() => {
    if (running) activeRun.current ??= {};
    const run = activeRun.current;
    if (!run || awaiting) return;
    if (!running) activeRun.current = null;
    const key = lastId && plans.get(lastId)?.key;
    // 已在 final_answer 开始时处理过的轮次，结束时尊重用户手动展开或收起的选择。
    if (!key || run.checkedKey === key) return;
    run.checkedKey = key;
    // 沿用 assistant-ui 的自动跟随判断，正在回看过程时保持展开。
    const keepOpen = !viewport.getState().isAtBottom;
    setExpanded((previous) => {
      if (previous.has(key) === keepOpen) return previous;
      const next = new Set(previous);
      if (keepOpen) next.add(key);
      else next.delete(key);
      return next;
    });
  }, [running, awaiting, viewport, plans, lastId]);

  return (
    <TurnContext.Provider
      value={{
        plans,
        expanded,
        toggle(key) {
          setExpanded((previous) => {
            const next = new Set(previous);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
          });
        },
      }}
    >
      {children}
    </TurnContext.Provider>
  );
}

export function useTurnPresentation() {
  const context = useContext(TurnContext);
  const id = useAuiState((s) => s.message.id);
  const plan = context?.plans.get(id);
  const expanded = !!plan && context?.expanded.has(plan.key);
  return {
    enabled: !!context,
    collapsed: expanded ? undefined : plan,
    trigger:
      plan?.head && context ? (
        <TurnTrigger expanded={!!expanded} toggle={() => context.toggle(plan.key)} seconds={plan.seconds} />
      ) : null,
  };
}

function TurnTrigger({
  expanded,
  toggle,
  seconds,
}: {
  expanded: boolean;
  toggle: () => void;
  seconds: number | undefined;
}) {
  const labels = useLocale('conversation');
  const renderTrigger = useContext(CollapseOnFinishContext)?.renderCollapseTrigger;
  const ref = useRef<HTMLButtonElement>(null);
  const customRef = useRef<HTMLDivElement>(null);
  const lock = useScrollLock<HTMLElement>(renderTrigger ? customRef : ref, 150);
  const handleToggle = () => {
    lock();
    toggle();
  };
  const duration =
    seconds === undefined
      ? undefined
      : seconds < 60
        ? formatPresentationMessage(labels.turnSeconds, { seconds })
        : formatPresentationMessage(labels.turnMinutes, { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
  if (renderTrigger) {
    return (
      <div ref={customRef} style={{ display: 'contents' }}>
        {renderTrigger({ expanded, duration, toggle: handleToggle })}
      </div>
    );
  }
  return (
    <button
      ref={ref}
      type="button"
      data-agent-ui-owned=""
      data-slot="aui_turn-trigger"
      className="text-muted-foreground hover:text-foreground mb-2 flex w-fit cursor-pointer items-center gap-1 rounded-sm border-0 bg-transparent px-0 py-1 text-[13px] leading-5 font-normal transition-colors"
      aria-expanded={expanded}
      onClick={handleToggle}
    >
      {duration ? formatPresentationMessage(labels.turnActivityWithDuration, { duration }) : labels.turnActivity}
      <ChevronRightIcon
        aria-hidden="true"
        size={14}
        className="transition-transform duration-150 motion-reduce:transition-none"
        style={{ transform: expanded ? 'rotate(90deg)' : undefined }}
      />
    </button>
  );
}

// 保持工具和业务组件挂载；hidden 同时阻止键盘和读屏访问已折叠内容。
export function TurnPart({ hidden, children }: { hidden: ReadonlySet<number> | undefined; children: ReactNode }) {
  const query = useAui().part.query;
  const hide = query?.type === 'index' && hidden?.has(query.index);
  return (
    <div hidden={hide} style={{ display: hide ? 'none' : 'contents' }}>
      {children}
    </div>
  );
}
