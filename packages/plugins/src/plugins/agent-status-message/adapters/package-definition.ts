// 注册Agent 状态消息的工具或消息渲染器；根组件返回 null，避免重复显示。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { AgentStatusMessagePlugin } from './index';
import manifestJson from './manifest.json';
export const agentStatusMessagePlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  toolkit: { mock_agent_status: { type: 'backend', display: 'standalone', render: AgentStatusMessagePlugin } },
  Component: () => null,
};
export default agentStatusMessagePlugin;
