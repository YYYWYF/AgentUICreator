// 注册Agent 状态消息的工具或消息渲染器；根组件返回 null，避免重复显示。
import { type UIPluginDefinition, parseUIPluginManifest } from '@za38.03/agent-ui-plugins/contracts';

import { MockAgentStatusToolUI } from './index';
import manifestJson from './manifest.json';

const plugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  toolkit: { mock_agent_status: { type: 'backend', display: 'standalone', render: MockAgentStatusToolUI } },
  Component: () => null,
};
export default plugin;
