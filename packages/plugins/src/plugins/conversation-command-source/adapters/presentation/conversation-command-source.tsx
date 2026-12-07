// 会话命令来源的无界面组件；具体命令能力由插件 setup 注册。
import type { ReactNode } from 'react';
export interface ConversationCommandSourcePluginProps {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
}
// 无界面入口：业务命令的读取和注册请查看同层的插件定义文件。
export function CanonicalConversationCommandSourcePlugin(_props: ConversationCommandSourcePluginProps) {
  return null;
}
