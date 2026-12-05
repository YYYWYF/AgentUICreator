// 助手形态的导航入口：默认使用工具栏展示，外部 props 可覆盖。
import { NavigationMenuPlugin as Implementation } from '@za38.03/agent-ui-plugins/navigation-menu';
import type { ComponentProps } from 'react';
export function NavigationMenuPlugin(props: ComponentProps<typeof Implementation>) {
  return <Implementation presentation='toolbar' {...props} />;
}
