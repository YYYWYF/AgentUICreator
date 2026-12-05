// 插件注册入口：将语言切换的清单、组件和服务依赖交给 Runtime。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/locale-switch';
import { LocaleSwitchPlugin } from './index';
const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: [],
  inject: ['agent-ui.locale'],
  optionalInject: [],
  Component: LocaleSwitchPlugin,
};
export default definition;
