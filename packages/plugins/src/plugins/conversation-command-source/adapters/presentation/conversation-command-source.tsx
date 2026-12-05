// 会话命令来源的无界面组件；具体命令能力由插件 setup 注册。
import type { ReactNode } from 'react';
export interface ConversationCommandSourcePluginProps {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
}
export function CanonicalConversationCommandSourcePlugin(_props: ConversationCommandSourcePluginProps) {
  return null;
}
