// 检索片段的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalRetrievalChunks, type RetrievalChunksPluginProps } from '@za38.03/agent-ui-plugins';
/** Compatibility entry; shared Runtime and presentation have one owner. */
export function RetrievalChunksToolUI(props: RetrievalChunksPluginProps) {
  return <CanonicalRetrievalChunks {...props} />;
}
