// 平台形态的列表入口：连接宿主会话服务，选择会话后切回聊天视图。
import { ConversationThreadListPlugin as Implementation } from '@za38.03/agent-ui-plugins/conversation-thread-list';
import { useTheme } from '@za38.03/agent-ui-runtime/ui';
import type { ComponentProps } from 'react';
import { useConversations } from '../../services/hooks/useConversations';
import {
  STACK_NAVIGATION_SERVICE,
  usePluginService,
  type StackNavigationService,
} from '@za38.03/agent-ui-plugins';

export function ConversationThreadListPlugin(props: ComponentProps<typeof Implementation>) {
  const { serviceAvailable, refresh } = useConversations();
  const snapshot = useConversations((state) => state);
  const theme = useTheme();
  const switcher = usePluginService<StackNavigationService>(STACK_NAVIGATION_SERVICE);
  return (
    <Implementation
      snapshot={snapshot}
      serviceAvailable={serviceAvailable}
      onRefresh={refresh}
      theme={theme}
      {...props}
      onSelect={(item) => {
        props.onSelect?.(item);
        if (switcher?.getSnapshot()?.stacks?.['main']?.viewIds.includes('chat')) switcher.selectView('main', 'chat');
      }}
    />
  );
}
