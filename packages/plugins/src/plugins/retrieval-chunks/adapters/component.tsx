// 检索片段的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalRetrievalChunks, type RetrievalChunksPluginProps } from '@za38.03/agent-ui-plugins';
export function RetrievalChunksPlugin(props: RetrievalChunksPluginProps) {
  return <CanonicalRetrievalChunks {...props} />;
}
