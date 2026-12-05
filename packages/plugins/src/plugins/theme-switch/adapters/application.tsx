// 主题切换的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { usePluginService } from '@za38.03/agent-ui-plugins';
import { ThemeSwitchPlugin as Implementation } from '@za38.03/agent-ui-plugins/theme-switch';
import { AGENT_UI_THEME_SERVICE, type AgentUIThemeService } from '@za38.03/agent-ui-runtime/ui/services/agent-ui-theme';
import type { ComponentProps } from 'react';

export function ThemeSwitchPlugin(props: ComponentProps<typeof Implementation>) {
  const service = usePluginService<AgentUIThemeService>(AGENT_UI_THEME_SERVICE);
  return <Implementation service={service} {...props} />;
}
