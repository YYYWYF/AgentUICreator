// 插件注册入口：将导航菜单的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { NavigationMenuPlugin } from './index';
import manifest from './manifest.json';
export const navigationMenuPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifest),
  inject: ['agent-ui.stack-navigation'],
  Component: NavigationMenuPlugin,
};
export default navigationMenuPlugin;
