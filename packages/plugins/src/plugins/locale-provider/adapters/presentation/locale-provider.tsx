// 语言服务的无界面组件；服务由插件 setup 创建并注册。
import type { ReactNode } from 'react';
export interface LocaleProviderPluginProps {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
}
// 无界面入口：语言服务的创建与注册在插件定义文件中完成。
export function CanonicalLocaleProviderPlugin(_props: LocaleProviderPluginProps) {
  return null;
}
