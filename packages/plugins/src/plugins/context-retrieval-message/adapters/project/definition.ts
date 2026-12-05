// 注册上下文检索消息的工具或消息渲染器；根组件返回 null，避免重复显示。
import { defineDataMessageUI } from '@za38.03/agent-ui-plugins';
import { type UIPluginDefinition, parseUIPluginManifest } from '@za38.03/agent-ui-plugins/contracts';

import { ContextRetrievalMessagePlugin } from './index';
import manifestJson from './manifest.json';

export const contextRetrievalMessagePlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  dataMessageUIs: [
    defineDataMessageUI<unknown>({
      name: 'CONTEXT_CONTENT',
      render: ContextRetrievalMessagePlugin,
    }),
  ],
  Component: () => null,
};

export default contextRetrievalMessagePlugin;
