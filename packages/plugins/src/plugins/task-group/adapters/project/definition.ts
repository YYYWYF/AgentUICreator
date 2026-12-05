// 插件注册入口：将任务分组的清单、组件和服务依赖交给 Runtime。
import { type UIPluginDefinition, parseUIPluginManifest } from '@za38.03/agent-ui-plugins/contracts';

import { TaskGroupPlugin } from './index';
import manifestJson from './manifest.json';

export const taskGroupPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  Component: TaskGroupPlugin,
};

export default taskGroupPlugin;
