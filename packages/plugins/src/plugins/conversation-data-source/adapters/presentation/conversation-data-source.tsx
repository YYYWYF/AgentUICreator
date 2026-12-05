// 会话数据源的无界面组件；业务读写能力由插件 setup 注册。
import type { ReactNode } from 'react';
export interface ConversationDataSourcePluginProps {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
}
export function CanonicalConversationDataSourcePlugin(_props: ConversationDataSourcePluginProps) {
  return null;
}
