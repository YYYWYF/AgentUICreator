// 根据消息发送方展示名称和头像，允许通过 props 定制身份外观。
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useAuiState } from '@assistant-ui/react';
import { useConversation } from '../../../../public.js';
import { BotIcon } from '../../../../plugin-support.js';
import { parseMessageSpeaker, type MessageSpeaker } from './message-speaker.js';
export type { MessageSpeaker } from './message-speaker.js';

export interface MessageIdentityOptions {
  /** 消息未携带发言者信息（或显式设为 null）时使用的默认头像与名称。 */
  readonly fallback?: MessageSpeaker;
  /** 完全自定义头像与名称区域的渲染方式。 */
  readonly render?: (props: { speaker: MessageSpeaker; messageId: string }) => ReactNode;
}

export const MessageIdentityContext = createContext<false | MessageIdentityOptions | undefined>(undefined);

function SpeakerAvatar({ url }: { url?: string }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  return <span data-slot='assistant-message-avatar' style={{ display: 'inline-flex', width: 28, height: 28, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: '50%', overflow: 'hidden' }}>
    {url && url !== failedUrl
      ? <img src={url} alt='' onError={() => setFailedUrl(url)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      : <BotIcon aria-hidden='true' size={20} />}
  </span>;
}

// 助手消息头部的头像与名称展示，相邻同发言者消息自动折叠重复头部。
export function AssistantMessageIdentity({ visible }: { visible?: boolean | undefined }) {
  const options = useContext(MessageIdentityContext);
  const speaker = useConversation(state => state.message.speaker);
  const messageId = useAuiState(state => state.message.id);
  const index = useAuiState(state => state.message.index);
  const previousMessage = useConversation(state => {
    const message = state.thread.messages[index - 1];
    return message?.role === 'assistant' ? message : undefined;
  });
  if (options === false) return null;
  const fallback = parseMessageSpeaker(options?.fallback);
  const current = speaker ?? fallback;
  if (!current) return null;
  const preceding = previousMessage ? previousMessage.speaker ?? fallback : undefined;
  if (visible === false || (visible === undefined && preceding?.id === current.id &&
    preceding.name === current.name && preceding.avatarUrl === current.avatarUrl)) return null;
  return <div data-agent-ui-owned='' data-slot='assistant-message-identity' data-speaker-id={current.id}
    style={{ display: 'flex', alignItems: 'center', gap: 8, marginBlockEnd: 12, color: 'var(--foreground)' }}>
    {options?.render ? options.render({ speaker: current, messageId }) : <>
      <SpeakerAvatar {...(current.avatarUrl ? { url: current.avatarUrl } : {})} />
      <span data-slot='assistant-message-name' style={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{current.name}</span>
    </>}
  </div>;
}
