// 回复底部区域的项目入口：在这里调整组件 props 或语义插槽的组合。
import { ConversationCanonicalResponseFooter } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import type { ComponentProps } from 'react';
export function ConversationResponseFooterPlugin({
  renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: UIPluginComponentProps & ComponentProps<typeof ConversationCanonicalResponseFooter>) {
  const actions = renderSlot('actions', null, { layout: 'inline' });
  return <ConversationCanonicalResponseFooter actions={actions} {...props} />;
}
