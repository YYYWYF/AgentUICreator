// 插件注册入口：将任务分组的清单、组件和服务依赖交给 Runtime。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/task-group';
import { TaskGroupPlugin } from './index';
const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: [],
  inject: [],
  optionalInject: [],
  Component: TaskGroupPlugin,
};
export default definition;
