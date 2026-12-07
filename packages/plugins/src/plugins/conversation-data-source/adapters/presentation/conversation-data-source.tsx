// 会话数据源的无界面组件；业务读写能力由插件 setup 注册。
import type { ReactNode } from 'react';
export interface ConversationDataSourcePluginProps {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
}
// 无界面入口：列表及详情请求由项目会话数据源实现，服务在插件定义中注册。
export function CanonicalConversationDataSourcePlugin(_props: ConversationDataSourcePluginProps) {
  return null;
}
