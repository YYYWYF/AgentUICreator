// 注册生成文件消息的工具或消息渲染器；根组件返回 null，避免重复显示。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { GeneratedFileMessagePlugin } from './index';
import manifestJson from './manifest.json';
export const generatedFileMessagePlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  toolkit: { generate_file: { type: 'backend', display: 'standalone', render: GeneratedFileMessagePlugin } },
  Component: () => null,
};
export default generatedFileMessagePlugin;
