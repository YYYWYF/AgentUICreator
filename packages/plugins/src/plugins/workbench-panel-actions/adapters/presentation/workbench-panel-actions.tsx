// 把面板操作接到工作台服务，供会话界面触发。
import { useLocale } from '../../../../public.js';
import type { WorkbenchPanelService } from '../../../../public.js';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
// 工作台快捷入口按钮配置：itemId 需与工作台面板中对应的页签 id 一致。
export interface WorkbenchPanelActionsProps extends Partial<UIPluginComponentProps> {
  service?: WorkbenchPanelService | undefined;
  items?: readonly { id: string; label: string }[] | undefined;
}
// 工作台快捷按钮：点击打开对应页签，未挂载工作台服务时自动禁用。
export function WorkbenchPanelActions({ service, items }: WorkbenchPanelActionsProps) {
  const messages = useLocale('workbenchPanel');
  const choices = items ?? [];
  if (choices.length === 0) return null;
  return <nav data-ui-plugin="workbench-panel-actions" className="workbench-panel-actions" aria-label={messages.open}>
    {choices.map(item => <button key={item.id} type="button" disabled={!service}
      onClick={() => service?.open(item.id)}>{item.label}</button>)}
  </nav>;
}
