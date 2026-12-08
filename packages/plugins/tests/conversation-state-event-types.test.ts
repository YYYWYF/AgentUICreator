import { expectTypeOf, it } from 'vitest';
import type { AssistantEventPayload } from '@assistant-ui/react';
import type { ThreadState } from '@assistant-ui/core/store';
import {
  useConversation, useConversationEvent,
  type ConversationEventMap, type ConversationEventOptions,
  type ConversationState, type ConversationThreadCapabilities, type ConversationThreadSnapshot,
  type ConversationOptionalState, type ConversationMessageState, type ConversationPartState,
} from '../dist/index.js';

it('ships typed lifecycle state and events compatible with the pinned runtime', () => {
  expectTypeOf<ThreadState>().toExtend<Omit<ConversationThreadSnapshot, 'messages' | 'state'>>();
  expectTypeOf<AssistantEventPayload>().toExtend<ConversationEventMap>();
  expectTypeOf<ConversationThreadSnapshot['isLoading']>().toEqualTypeOf<boolean>();
  expectTypeOf<ConversationThreadSnapshot['isSendDisabled']>().toEqualTypeOf<boolean>();
  expectTypeOf<ConversationThreadSnapshot['capabilities']>().toEqualTypeOf<ConversationThreadCapabilities>();
  expectTypeOf<ConversationThreadSnapshot['suggestions'][number]['prompt']>().toEqualTypeOf<string>();
  expectTypeOf<ConversationState['threads']['mainThreadId']>().toEqualTypeOf<string>();
  expectTypeOf<ConversationState['threads']['loadError']>().toEqualTypeOf<unknown>();
  expectTypeOf<ConversationState['threads']['threadItems'][number]['id']>().toEqualTypeOf<string>();
  expectTypeOf<ConversationState['threads']['threadItems'][number]>().toExtend<Readonly<Record<string, unknown>>>();
  expectTypeOf<ConversationState['threadListItem']['remoteId']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<ConversationEventOptions['scope']>().toEqualTypeOf<'current' | 'all' | undefined>();
});

it('ships precise optional views and a separate rendered thread identity', () => {
  expectTypeOf<ConversationState['optional']>().toEqualTypeOf<ConversationOptionalState>();
  expectTypeOf<ConversationOptionalState['thread']>().toEqualTypeOf<ConversationThreadSnapshot | undefined>();
  expectTypeOf<ConversationOptionalState['message']>().toEqualTypeOf<ConversationMessageState | undefined>();
  expectTypeOf<ConversationOptionalState['part']>().toEqualTypeOf<ConversationPartState | undefined>();
  expectTypeOf<ConversationOptionalState['threads']>().toEqualTypeOf<ConversationState['threads'] | undefined>();
  expectTypeOf<ConversationOptionalState['threadListItem']>().toEqualTypeOf<ConversationState['threadListItem'] | undefined>();
  expectTypeOf<ConversationThreadSnapshot['threadId']>().toEqualTypeOf<string | undefined>();
});

function useTypedEvents() {
  const messageId = useConversation(s => s.optional.message?.id);
  expectTypeOf(messageId).toEqualTypeOf<string | undefined>();
  useConversation(s => {
    // @ts-expect-error a missing message must be checked before reading its identity
    s.optional.message.id;
    return s.optional.part?.messageId;
  });
  useConversationEvent('composer.send', payload => {
    expectTypeOf(payload.chars).toEqualTypeOf<number>();
    expectTypeOf(payload.messageId).toEqualTypeOf<string | undefined>();
    // @ts-expect-error a send event does not carry an attachment error reason
    payload.reason;
  });
  useConversationEvent('composer.attachmentAddError', payload => {
    expectTypeOf(payload.reason).toEqualTypeOf<'no-adapter' | 'not-accepted' | 'adapter-error'>();
  }, { scope: 'all' });
  useConversationEvent('threads.selectionChanged', payload => {
    expectTypeOf(payload.previousThreadId).toEqualTypeOf<string>();
  });
  // @ts-expect-error application CUSTOM events use the separate schema-based application event API
  useConversationEvent('CUSTOM', () => {});
  // @ts-expect-error frontend event names are closed
  useConversationEvent('unknown.event', () => {});
  // @ts-expect-error the public API names the root scope as all
  useConversationEvent('thread.runEnd', () => {}, { scope: '*' });
}
