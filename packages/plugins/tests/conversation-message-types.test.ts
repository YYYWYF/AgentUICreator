import { expectTypeOf, it } from 'vitest';
import type { ThreadMessage } from '@assistant-ui/react';
import type { MessageState } from '@assistant-ui/core/store';
import {
  useConversation,
  type ConversationMessageContentPart,
  type ConversationMessageState,
  type ConversationMessageStatus,
  type ConversationMessageView,
  type ConversationMessageController,
  type ConversationMessageBranchTarget,
  type ConversationMessageEditState,
  type ConversationPartState,
  type ConversationMessagePartState,
  type ConversationPartStatus,
  type ConversationToolCallProps,
  type ToolCallData,
  type ConversationState,
  type ConversationThreadSnapshot,
  type ConversationThreadController,
} from '../dist/index.js';

it('ships typed message identity, content, lifecycle and scoped presentation fields', () => {
  expectTypeOf<ConversationState['message']>().toEqualTypeOf<ConversationMessageState>();
  expectTypeOf<ConversationMessageState['id']>().toEqualTypeOf<string>();
  expectTypeOf<ConversationMessageState['role']>().toEqualTypeOf<'user' | 'assistant' | 'system'>();
  expectTypeOf<ConversationMessageState['createdAt']>().toEqualTypeOf<Date>();
  expectTypeOf<ConversationMessageState['status']>().toEqualTypeOf<ConversationMessageStatus | undefined>();
  expectTypeOf<ConversationMessageState['content'][number]>().toEqualTypeOf<ConversationMessageContentPart>();
  expectTypeOf<ConversationMessageState['index']>().toEqualTypeOf<number>();
  expectTypeOf<ConversationMessageState['parentId']>().toEqualTypeOf<string | null>();
  expectTypeOf<ConversationMessageState['isLast']>().toEqualTypeOf<boolean>();
  expectTypeOf<ConversationMessageState['branchNumber']>().toEqualTypeOf<number>();
  expectTypeOf<ConversationMessageState['branchCount']>().toEqualTypeOf<number>();
  expectTypeOf<ConversationMessageState['isCopied']>().toEqualTypeOf<boolean>();
  expectTypeOf<ConversationMessageState['isHovering']>().toEqualTypeOf<boolean>();
  expectTypeOf<ConversationMessageState['composer']>().toEqualTypeOf<ConversationMessageEditState>();
  expectTypeOf<ReturnType<ConversationThreadController['message']>>().toEqualTypeOf<ConversationMessageController>();
  expectTypeOf<ConversationThreadSnapshot['messages'][number]>().toEqualTypeOf<ConversationMessageView>();
  expectTypeOf<ThreadMessage>().toExtend<Pick<ConversationMessageView, 'id' | 'role' | 'createdAt' | 'content' | 'status' | 'metadata'>>();
  expectTypeOf<MessageState>().toExtend<Pick<ConversationMessageState,
    'parentId' | 'index' | 'isLast' | 'branchNumber' | 'branchCount' | 'isCopied' | 'isHovering'
  >>();
});

it('keeps message actions typed and disallows ambiguous branch targets', () => {
  expectTypeOf<ConversationMessageController['saveEdit']>().toEqualTypeOf<() => void>();
  expectTypeOf<ConversationMessageController['setEditText']>().toEqualTypeOf<(text: string) => void>();
  expectTypeOf<ConversationMessageController['switchToBranch']>().parameter(0).toEqualTypeOf<ConversationMessageBranchTarget>();
  // @ts-expect-error choose either a direction or a branch ID
  const invalid: ConversationMessageBranchTarget = { position: 'next', branchId: 'other' };
  expectTypeOf(invalid).not.toBeAny();
});

it('ships a typed current part and tool location without upstream state types', () => {
  expectTypeOf<ConversationState['part']>().toEqualTypeOf<ConversationPartState>();
  expectTypeOf<ConversationPartState['messageId']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<ConversationPartState['index']>().toEqualTypeOf<number | undefined>();
  expectTypeOf<ConversationPartState['status']>().toEqualTypeOf<ConversationPartStatus>();
  expectTypeOf<ConversationToolCallProps['messageId']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<ConversationToolCallProps['partIndex']>().toEqualTypeOf<number | undefined>();
  expectTypeOf<ToolCallData['messageId']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<ToolCallData['partIndex']>().toEqualTypeOf<number | undefined>();
});

it('ships readonly message parts with confirmed ownership and canonical status', () => {
  expectTypeOf<ConversationMessageState['parts']>().toEqualTypeOf<readonly ConversationMessagePartState[]>();
  expectTypeOf<ConversationMessagePartState['messageId']>().toEqualTypeOf<string>();
  expectTypeOf<ConversationMessagePartState['index']>().toEqualTypeOf<number>();
  expectTypeOf<ConversationMessagePartState['status']>().toEqualTypeOf<ConversationPartStatus>();
});

// Compile the consumer path using only the product Hook and its declared state.
function useMessageDetails() {
  const id: string = useConversation(state => state.message.id);
  const role: 'user' | 'assistant' | 'system' = useConversation(state => state.message.role);
  const content = useConversation(state => state.message.content);
  const status = useConversation(state => state.message.status);
  const parts = useConversation(state => state.message.parts);
  for (const part of parts) {
    expectTypeOf(part.messageId).toEqualTypeOf<string>();
    expectTypeOf(part.index).toEqualTypeOf<number>();
    if (part.type === 'tool-call') expectTypeOf(part.args).toEqualTypeOf<unknown>();
    // @ts-expect-error message part status is readonly
    part.status = { type: 'complete' };
  }
  // @ts-expect-error the message parts array is readonly
  parts.push(parts[0]!);
  const part = useConversation(state => state.part);
  expectTypeOf(part.messageId).toEqualTypeOf<string | undefined>();
  if (part.type === 'tool-call') expectTypeOf(part.toolCallId).toEqualTypeOf<string>();
  for (const part of content) {
    if (part.type === 'text' || part.type === 'reasoning') expectTypeOf(part.text).toEqualTypeOf<string>();
    if (part.type === 'tool-call') {
      expectTypeOf(part.toolCallId).toEqualTypeOf<string>();
      expectTypeOf(part.argsText).toEqualTypeOf<string>();
      expectTypeOf(part.args).toEqualTypeOf<unknown>();
      expectTypeOf(part.result).toEqualTypeOf<unknown>();
    }
    if (part.type === 'data') expectTypeOf(part.data).toEqualTypeOf<unknown>();
    if (part.type === 'source' && part.sourceType === 'url') expectTypeOf(part.url).toEqualTypeOf<string>();
    if (part.type === 'source' && part.sourceType === 'document') expectTypeOf(part.mediaType).toEqualTypeOf<string>();
    // @ts-expect-error business payloads must be narrowed before accessing fields
    if (part.type === 'data') part.data.value;
  }
  if (status?.type === 'incomplete') expectTypeOf(status.reason).toEqualTypeOf<
    'cancelled' | 'tool-calls' | 'length' | 'content-filter' | 'other' | 'error'
  >();
  return { id, role };
}

it('infers product selector results without upstream hooks or casts', () => {
  expectTypeOf<ReturnType<typeof useMessageDetails>>().toEqualTypeOf<{ id: string; role: 'user' | 'assistant' | 'system' }>();
});
