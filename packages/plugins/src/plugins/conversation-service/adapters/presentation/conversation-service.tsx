// 会话服务的无界面组件；服务的创建与清理由插件 definition 中的 setup 负责。
import type { ReactNode } from 'react';
export interface ConversationServicePluginProps {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
}
export function CanonicalConversationServicePlugin(_props: ConversationServicePluginProps) {
  return null;
}
