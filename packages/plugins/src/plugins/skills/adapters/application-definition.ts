// 注册技能选择所需服务；setup 创建实例，返回的清理函数在卸载时执行。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/skills';
import { SkillsPlugin } from './index';
const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: ['conversation.skills'],
  optionalInject: ['agent-ui.locale'],
  setup: context => implementation.setup?.(context),
  Component: SkillsPlugin,
};
export default definition;
