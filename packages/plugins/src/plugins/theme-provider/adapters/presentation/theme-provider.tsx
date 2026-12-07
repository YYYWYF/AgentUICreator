// 主题服务的无界面组件；服务由插件 setup 创建并注册。
import type { ReactNode } from 'react';
export interface ThemeProviderPluginProps {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
}
// 无界面入口：主题服务由插件定义创建，主题样式由统一根容器承载。
export function CanonicalThemeProviderPlugin(_props: ThemeProviderPluginProps) {
  return null;
}
