// 插件注册入口：将主题切换的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { ThemeSwitchPlugin } from './index';
import manifestJson from './manifest.json';
export const themeSwitchPlugin = {
  manifest: parseUIPluginManifest(manifestJson),
  provides: [],
  inject: ['agent-ui.theme'],
  optionalInject: ['agent-ui.locale'],
  Component: ThemeSwitchPlugin,
} satisfies UIPluginDefinition;
export default themeSwitchPlugin;
