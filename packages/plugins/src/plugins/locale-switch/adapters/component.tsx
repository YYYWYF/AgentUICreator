// 语言切换的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalLocaleSwitchPlugin, type LocaleSwitchPluginProps } from '@za38.03/agent-ui-plugins';
import './styles.css';
export function LocaleSwitchPlugin(props: LocaleSwitchPluginProps) {
  return <CanonicalLocaleSwitchPlugin {...props} />;
}
