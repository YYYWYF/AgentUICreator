// 将图表消息渲染器绑定到指定消息类型，供插件 definition 注册。
import { CanonicalChartMessage, defineDataMessageUI } from '@za38.03/agent-ui-plugins';
import './style.css';
export const chartMessageUI = defineDataMessageUI<unknown>({ name: 'chart', render: CanonicalChartMessage });
