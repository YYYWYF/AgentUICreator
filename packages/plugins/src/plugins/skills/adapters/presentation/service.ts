// 按 Thread 保存已选技能，并在发送、重置或切换会话时释放对应输入数据。
import type { ComposerData } from '@za38.03/agent-ui-plugins/composer-support';
import { readConversationSkillData, type ConversationSkillData } from './skill-data.js';

export const CONVERSATION_SKILLS_SERVICE = 'conversation.skills';
interface SkillSelection {
  skill: ConversationSkillData;
  release: () => void;
}
export interface ConversationSkillComposerBinding {
  setData(data: ComposerData): () => void;
}
/** 技能通过此绑定观察宿主已有的会话生命周期。 */
export interface ConversationSkillsLifecycle {
  readonly identity: object;
  getThreadId(): string;
  subscribe(listener: () => void): () => void;
  observeComposer(threadId: string, listener: (event: 'submit' | 'send' | 'reset') => void): () => void;
}
// 技能选择服务：按会话读取、选择和清除技能，并订阅已有会话生命周期。
export interface ConversationSkillsService {
  getSnapshot(threadId: string): ConversationSkillData | null;
  subscribe(listener: () => void): () => void;
  select(threadId: string, skill: ConversationSkillData, composer: ConversationSkillComposerBinding): void;
  clear(threadId: string): void;
  /** 观察现有标准运行时，复用其会话状态。 */
  connect(lifecycle: ConversationSkillsLifecycle): void;
  dispose(): void;
}

/** 在技能插件的 setup 中创建，每个 Agent 服务作用域各一份。 */
export function createConversationSkillsService(): ConversationSkillsService {
  const entries = new Map<string, SkillSelection>();
  const listeners = new Set<() => void>();
  let runtime: ConversationSkillsLifecycle | undefined;
  let disconnect: (() => void) | undefined;
  let disposed = false;
  function clear(threadId: string) {
    const entry = entries.get(threadId);
    if (!entry) return;
    entries.delete(threadId);
    entry.release();
    for (const listener of listeners) listener();
  }
  return {
    getSnapshot: threadId => entries.get(threadId)?.skill ?? null,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    select(threadId, value, composer) {
      if (disposed) return;
      const parsed = readConversationSkillData(value);
      if (!parsed) throw new Error('AGENT_UI_INVALID_SKILL');
      const skill = Object.freeze({ id: parsed.id, label: parsed.label });
      // 先校验并写入新数据，写入失败时保留原有选择。
      // 保存释放函数，清除技能时只撤回它写入的输入数据。
      const release = composer.setData({ ...skill });
      entries.get(threadId)?.release();
      entries.set(threadId, { skill, release });
      for (const listener of listeners) listener();
    },
    clear,
    connect(nextRuntime) {
      if (disposed || runtime?.identity === nextRuntime.identity) return;
      disconnect?.();
      for (const threadId of [...entries.keys()]) clear(threadId);
      runtime = nextRuntime;
      let active = nextRuntime.getThreadId();
      let stopComposer = () => {};
      function observeComposer() {
        stopComposer();
        const threadId = active;
        let submitted: SkillSelection | undefined;
        stopComposer = nextRuntime.observeComposer(threadId, event => {
          if (event === 'submit') submitted = entries.get(threadId);
          // 只清除本次已发送的选择，保留发送期间新选中的技能。
          if (event === 'send') {
            if (entries.get(threadId) === submitted) clear(threadId);
            submitted = undefined;
          }
          if (event === 'reset') clear(threadId);
        });
      }
      observeComposer();
      const stopThreads = nextRuntime.subscribe(() => {
        const next = nextRuntime.getThreadId();
        if (next === active) return;
        clear(active);
        active = next;
        observeComposer();
      });
      disconnect = () => { stopThreads(); stopComposer(); };
    },
    dispose() {
      disposed = true;
      disconnect?.();
      for (const threadId of [...entries.keys()]) clear(threadId);
      listeners.clear();
    },
  };
}
