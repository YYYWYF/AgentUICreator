// 主题切换的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalThemeSwitchPlugin, type ThemeSwitchPluginProps } from '@za38.03/agent-ui-plugins';
import './styles.css';
export function ThemeSwitchPlugin(props: ThemeSwitchPluginProps) {
  return <CanonicalThemeSwitchPlugin {...props} />;
}
