// 图表消息的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalChartMessage, type ChartMessageProps } from '@za38.03/agent-ui-plugins';
import './style.css';
export function ChartMessagePlugin(props: ChartMessageProps) {
  return <CanonicalChartMessage {...props} />;
}
