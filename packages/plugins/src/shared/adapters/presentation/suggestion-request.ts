// 把建议问题存入当前输入框的数据区；发送后只释放本次选择的数据。
import { useContext, useState, type MouseEvent } from 'react';
import { snapshotAgentUIContext } from '@za38.03/agent-ui-core';
import { PluginInstanceContext } from '@za38.03/agent-ui-runtime/plugin-api';
import { ConversationComposerDataContext, useComposer, type ComposerData } from '@za38.03/agent-ui-plugins/composer-support';
import type { ConversationSuggestionRequestItem } from '../../../public.js';

/** 原生建议组件继续负责插入文字和禁用状态。 */
export function useSuggestionRequest(item: ConversationSuggestionRequestItem,
  send: boolean,
  clearComposer: boolean | undefined, onClick: ((event: MouseEvent<HTMLButtonElement>) => void) | undefined) {
  const context = useContext(ConversationComposerDataContext);
  const instance = useContext(PluginInstanceContext);
  const composer = useComposer(instance?.instance.pluginId === 'conversation-suggestions' ? undefined : 'suggestions');
  const [failed, setFailed] = useState(false);
  return { failed, onClick: (event: MouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (!context) return; // 保留独立使用 assistant-ui 时的展示行为。
    try {
      const raw = snapshotAgentUIContext({ item: Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined)) })!.item as ComposerData;
      if (!item.prompt) throw new Error('AGENT_UI_INVALID_COMPOSER_DATA');
      // 替换建议时只替换当前来源的上一次选择，保留其他插件的数据。
      if (clearComposer !== false) composer.clearData();
      const release = composer.setData(raw, { reference: { token: item.prompt, text: item.prompt, fallbackText: item.prompt } });
      setFailed(false);
      if (send) queueMicrotask(release); // 只释放本次点击写入的数据，保留之后新建的草稿。
    } catch {
      event.preventDefault();
      setFailed(true);
    }
  } };
}
