// 主题服务的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { ThemeProviderPlugin as Implementation } from '@za38.03/agent-ui-plugins/theme-provider';
import type { ComponentProps } from 'react';
export function ThemeProviderPlugin(props: ComponentProps<typeof Implementation>) {
  return <Implementation {...props} />;
}
