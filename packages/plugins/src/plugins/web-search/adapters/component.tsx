// 网页搜索的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalWebSearch, type WebSearchPluginProps } from '@za38.03/agent-ui-plugins';
export function WebSearchPlugin(props: WebSearchPluginProps) {
  return <CanonicalWebSearch {...props} />;
}
