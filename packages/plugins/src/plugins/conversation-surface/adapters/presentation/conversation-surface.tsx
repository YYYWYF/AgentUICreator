// 组合会话主体，并将语义插槽接到消息、输入框与回复底部区域。
import {ConversationAdapter as DefaultAdapter} from "@za38.03/agent-ui-runtime/ui";
import type {ConversationSurfacePresentationProps} from "@za38.03/agent-ui-runtime/presentation";
import {ConversationSurface as OwnedSurface} from "./surface.js";
import {ConversationWelcome} from "./welcome.js";
import {useLocale} from "../../../../public.js";
import {isAgentUITheme,AGENT_UI_DEFAULT_THEME} from "../../../../public.js";
const Surface=(props:ConversationSurfacePresentationProps)=><OwnedSurface {...props} theme={isAgentUITheme(props.theme)?props.theme:AGENT_UI_DEFAULT_THEME}/>;
function DefaultWelcome(){const messages=useLocale("conversation");return <ConversationWelcome title={messages.welcome} description={messages.welcomeDescription||undefined}/>;}
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import { MessageIdentityContext, type MessageIdentityOptions } from './message-identity.js';
export type { MessageSpeaker, MessageIdentityOptions } from './message-identity.js';
export interface ConversationSurfaceAdapterProps {
  Surface?: ComponentType<ConversationSurfacePresentationProps>;
  autoFocus?: boolean;
  className?: string;
  rendererSlots?: {
    toolTimeline?: boolean;
    reasoningGroup?: boolean;
    thinkingIndicator?: boolean;
    transientMessages?: boolean;
  };
  welcome?: ReactNode;
  suggestions?: ReactNode;
  composer?: ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
}
export interface ConversationSurfacePluginProps extends Omit<ComponentProps<'div'>, 'children'> {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
  Adapter?: ComponentType<ConversationSurfaceAdapterProps>;
  rendererSlots?: ConversationSurfaceAdapterProps['rendererSlots'];
  snapshot?: { mode?: string; detailStatus?: string };
  autoFocus?: boolean;
  welcome?: ReactNode;
  suggestions?: ReactNode;
  composer?: ReactNode;
  messageIdentity?: false | MessageIdentityOptions;
}
export function CanonicalConversationSurfacePlugin({
  renderSlot = (_name, fallback) => fallback,
  renderScopedSlot = (_name, _scope, fallback) => fallback,
  Adapter = DefaultAdapter,
  rendererSlots,
  snapshot,
  autoFocus,
  welcome: welcomeContent,
  suggestions: suggestionContent,
  composer: composerContent,
  messageIdentity,
  ...rootProps
}: ConversationSurfacePluginProps) {
  const welcome = renderSlot('emptyWelcome', welcomeContent ?? <DefaultWelcome/>);
  const suggestions = renderSlot('emptySuggestions', suggestionContent ?? null);
  const headerActions = renderSlot('headerActions', null);
  const composer = renderSlot('composer', composerContent ?? null);
  const renderConversationScopedSlot = (
    slotName: string,
    scope: { kind: string; value: unknown },
    fallback?: ReactNode,
  ): ReactNode => {
    switch (slotName) {
      case 'transientMessages':
        return renderScopedSlot('transientMessages', scope, fallback);
      case 'userEditComposer':
        return renderScopedSlot('userEditComposer', scope, fallback);
      case 'reasoningGroup':
        return renderScopedSlot('reasoningGroup', scope, fallback);
      case 'thinkingIndicator':
        return renderScopedSlot('thinkingIndicator', scope, fallback);
      case 'toolTimeline':
        return renderScopedSlot('toolTimeline', scope, fallback);
      case 'toolGroup':
        return renderScopedSlot('toolGroup', scope, fallback);
      case 'toolFallback':
        return renderScopedSlot('toolFallback', scope, fallback);
      case 'taskGroup':
        return renderScopedSlot('taskGroup', scope, fallback);
      case 'assistantResponseFooter':
        return renderScopedSlot('assistantResponseFooter', scope, fallback);
      default:
        throw new Error(`Unknown Conversation renderer Slot "${slotName}"`);
    }
  };

  return (
    <div
      {...rootProps}
      className={['conversation-surface-plugin', rootProps.className].filter(Boolean).join(' ')}
      data-conversation-detail-status={snapshot?.detailStatus}
      data-conversation-mode={snapshot?.mode}
      data-ui-plugin='conversation-surface'
    >
      <div className='conversation-surface-header-actions' data-conversation-surface-slot='headerActions'>
        {headerActions}
      </div>
      <MessageIdentityContext.Provider value={messageIdentity}>
        {Adapter ? (
          <Adapter
            Surface={Surface}
            {...(autoFocus === undefined ? {} : { autoFocus })}
            {...(rendererSlots === undefined ? {} : { rendererSlots })}
            welcome={welcome}
            suggestions={suggestions}
            composer={composer}
            renderScopedSlot={renderConversationScopedSlot}
          />
        ) : null}
      </MessageIdentityContext.Provider>
    </div>
  );
}
