// 插件注册入口：将主题切换的清单、组件和服务依赖交给 Runtime。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/theme-switch';
import { ThemeSwitchPlugin } from './index';
const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: [],
  inject: ['agent-ui.theme'],
  optionalInject: ['agent-ui.locale'],
  Component: ThemeSwitchPlugin,
};
export default definition;
