// 主题服务的无界面组件；服务由插件 setup 创建并注册。
import type { ReactNode } from 'react';
export interface ThemeProviderPluginProps {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
}
export function CanonicalThemeProviderPlugin(_props: ThemeProviderPluginProps) {
  return null;
}
