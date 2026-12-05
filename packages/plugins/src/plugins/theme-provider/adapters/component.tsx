// 主题服务的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalThemeProviderPlugin, type ThemeProviderPluginProps } from '@za38.03/agent-ui-plugins';
export function ThemeProviderPlugin(props: ThemeProviderPluginProps) {
  return <CanonicalThemeProviderPlugin {...props} />;
}
