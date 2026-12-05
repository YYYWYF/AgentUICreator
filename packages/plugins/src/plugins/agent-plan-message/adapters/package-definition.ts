// 注册Agent 计划消息的工具或消息渲染器；根组件返回 null，避免重复显示。
import { defineDataMessageUI } from '@za38.03/agent-ui-plugins';
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { AgentPlanMessagePlugin } from './index';
import manifestJson from './manifest.json';
export const agentPlanMessagePlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  dataMessageUIs: [defineDataMessageUI<unknown>({ name: 'agui-activity/agent-plan', render: AgentPlanMessagePlugin })],
  Component: () => null,
};
export default agentPlanMessagePlugin;
