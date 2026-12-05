// 注册任务进度消息的工具或消息渲染器；根组件返回 null，避免重复显示。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { JobProgressMessagePlugin } from './index';
import manifestJson from './manifest.json';
export const jobProgressMessagePlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  toolkit: { run_ci_job: { type: 'backend', display: 'standalone', render: JobProgressMessagePlugin } },
  Component: () => null,
};
export default jobProgressMessagePlugin;
