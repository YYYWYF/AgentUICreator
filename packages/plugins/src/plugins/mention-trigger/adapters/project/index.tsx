// 提及菜单的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalConversationMentionTrigger as Implementation } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import { usePluginService } from '@za38.03/agent-ui-runtime/ui/runtime/plugins/index';
import type { ComponentProps } from 'react';
import { CONVERSATION_MENTION_SOURCE, type ConversationMentionSource } from '@za38.03/agent-ui-plugins/composer-triggers';

export function ConversationMentionTrigger(
  props: ComponentProps<typeof Implementation> & Partial<UIPluginComponentProps>,
) {
  const source = usePluginService<ConversationMentionSource>(CONVERSATION_MENTION_SOURCE);
  return <Implementation source={source} {...props} />;
}
