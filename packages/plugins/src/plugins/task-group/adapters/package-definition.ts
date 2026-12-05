// 插件注册入口：将任务分组的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { TaskGroupPlugin } from './index';
import manifestJson from './manifest.json';
export const taskGroupPlugin = {
  manifest: parseUIPluginManifest(manifestJson),
  provides: [],
  inject: [],
  optionalInject: [],
  Component: TaskGroupPlugin,
} satisfies UIPluginDefinition;
export default taskGroupPlugin;
