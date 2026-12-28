// 登录入口的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalYstLoginPlugin, type YstLoginPluginProps } from '@za38.03/agent-ui-plugins';
import './styles.css';
export function YstLoginPlugin(props: YstLoginPluginProps) {
  return <CanonicalYstLoginPlugin {...props} />;
}
