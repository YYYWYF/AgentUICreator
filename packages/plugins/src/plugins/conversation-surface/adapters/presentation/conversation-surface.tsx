// 组合会话主体，并将语义插槽接到消息、输入框与回复底部区域。
import {ConversationAdapter as DefaultAdapter} from "@za38.03/agent-ui-runtime/ui";
import type {ConversationSurfacePresentationProps} from "@za38.03/agent-ui-runtime/presentation";
import {ConversationSurface as OwnedSurface} from "./surface.js";
import {ConversationWelcome} from "./welcome.js";
import {useLocale} from "../../../../public.js";
import {isAgentUITheme,AGENT_UI_DEFAULT_THEME} from "../../../../public.js";
const Surface=(props:ConversationSurfacePresentationProps)=><OwnedSurface {...props} theme={isAgentUITheme(props.theme)?props.theme:AGENT_UI_DEFAULT_THEME}/>;
function DefaultWelcome(){const messages=useLocale("conversation");return <ConversationWelcome title={messages.welcome} description={messages.welcomeDescription||undefined}/>;}
import { type ComponentProps, type ComponentType, type ReactNode, useLayoutEffect, useMemo, useRef } from 'react';
import { CollapseOnFinishContext } from './thread/turn-collapse.js';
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
// 会话主区域配置项：欢迎页、推荐问题、输入框与消息头像名称等展示配置。
export interface ConversationSurfacePluginProps extends Omit<ComponentProps<'div'>, 'children'> {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
  Adapter?: ComponentType<ConversationSurfaceAdapterProps>;
  /** 标记哪些消息子区域（思考过程、工具时间线等）已由独立插件接管。 */
  rendererSlots?: ConversationSurfaceAdapterProps['rendererSlots'];
  snapshot?: { mode?: string; detailStatus?: string };
  autoFocus?: boolean;
  /** 空会话时显示的默认欢迎页；如果配置了对应插槽插件会被插槽替换。 */
  welcome?: ReactNode;
  /** 空会话时显示的推荐问题区。 */
  suggestions?: ReactNode;
  /** 底部输入框区域。 */
  composer?: ReactNode;
  /** 助手消息的头像与昵称配置；传 false 可隐藏身份栏。 */
  messageIdentity?: false | MessageIdentityOptions;
  /** 成功完成后收起本轮执行过程，保留最终正文和交付内容。 */
  collapseOnFinish?: boolean;
  /** 自定义执行过程的展开和收起入口。仅在开启 collapseOnFinish 且本轮有可折叠内容时调用。 */
  renderCollapseTrigger?: (props: {
    expanded: boolean;
    /** 按当前语言格式化的耗时，例如“6 秒”。没有可展示的耗时时为 undefined。 */
    duration: string | undefined;
    toggle: () => void;
  }) => ReactNode;
}
// 会话主区域入口：将欢迎页、建议区、消息流、工具展示与输入框组装在一起。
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
  collapseOnFinish = false,
  renderCollapseTrigger,
  ...rootProps
}: ConversationSurfacePluginProps) {
  const collapse = useMemo(
    () => collapseOnFinish ? { renderCollapseTrigger } : null,
    [collapseOnFinish, renderCollapseTrigger],
  );
  const welcome = renderSlot('emptyWelcome', welcomeContent ?? <DefaultWelcome/>);
  const suggestions = renderSlot('emptySuggestions', suggestionContent ?? null);
  const headerActions = renderSlot('headerActions', null);
  const headerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const header = headerRef.current;
    const surface = header?.parentElement;
    const view = surface?.ownerDocument.defaultView;
    if (!header || !surface || !view?.ResizeObserver || view.CSS?.supports('container-type: inline-size')) return;
    // Mirror the 44rem container query and :has() for dynamically filled slots.
    const update = () => {
      const rem = Number.parseFloat(view.getComputedStyle(surface.ownerDocument.documentElement).fontSize);
      header.toggleAttribute('data-header-narrow', surface.clientWidth <= 44 * rem);
      header.toggleAttribute('data-header-empty', !header.querySelector('.app-ui-plugin-instance'));
    };
    const size = new view.ResizeObserver(update);
    const content = new view.MutationObserver(update);
    size.observe(surface);
    content.observe(header, { childList: true, subtree: true });
    update();
    return () => {
      size.disconnect();
      content.disconnect();
    };
  }, []);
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
      <div ref={headerRef} className='conversation-surface-header-actions' data-conversation-surface-slot='headerActions'>
        {headerActions}
      </div>
      <MessageIdentityContext.Provider value={messageIdentity}>
        <CollapseOnFinishContext.Provider value={collapse}>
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
        </CollapseOnFinishContext.Provider>
      </MessageIdentityContext.Provider>
    </div>
  );
}
