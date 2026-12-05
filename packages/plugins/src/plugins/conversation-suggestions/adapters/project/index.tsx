// 建议问题的项目入口：在这里调整组件 props 或语义插槽的组合。
import { ConversationCanonicalSuggestions } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import type { ComponentProps } from 'react';
import './styles.css';
export function ConversationSuggestionsPlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: UIPluginComponentProps & ComponentProps<typeof ConversationCanonicalSuggestions>) {
  return <ConversationCanonicalSuggestions {...props} />;
}
