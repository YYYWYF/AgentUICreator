// 斜杠命令菜单的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalConversationSlashCommandTrigger as Implementation } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import { usePluginService } from '@za38.03/agent-ui-runtime/ui/runtime/plugins/index';
import type { ComponentProps } from 'react';
import { CONVERSATION_COMMAND_SOURCE, type ConversationCommandRegistry } from '@za38.03/agent-ui-plugins/composer-triggers';

export function ConversationSlashCommandTrigger(
  props: ComponentProps<typeof Implementation> & Partial<UIPluginComponentProps>,
) {
  const source = usePluginService<ConversationCommandRegistry>(CONVERSATION_COMMAND_SOURCE);
  return <Implementation source={source} {...props} />;
}
