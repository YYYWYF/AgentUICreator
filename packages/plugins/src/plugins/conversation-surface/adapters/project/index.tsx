// 会话界面的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalConversationSurfacePlugin as Implementation } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import { ConversationAdapter, ConversationWelcomeFallback } from '@za38.03/agent-ui-runtime/ui';
import { useConversationRendererSlots } from '@za38.03/agent-ui-runtime/ui/agent-ui/conversation/useConversationRendererSlots';
import type { ComponentProps } from 'react';
import { useConversations } from '../../services/hooks/useConversations';
import './styles.css';

export function ConversationSurfacePlugin(
  props: ComponentProps<typeof Implementation> & Partial<UIPluginComponentProps>,
) {
  const rendererSlots = useConversationRendererSlots();
  const mode = useConversations(state => state.mode);
  const detailStatus = useConversations(state => state.detailStatus);
  const snapshot = { mode, detailStatus };
  return (
    <Implementation
      collapseOnFinish
      Adapter={ConversationAdapter}
      rendererSlots={rendererSlots}
      snapshot={snapshot}
      welcome={<ConversationWelcomeFallback />}
      {...props}
    />
  );
}
