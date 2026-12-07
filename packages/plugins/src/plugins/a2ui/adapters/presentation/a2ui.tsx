import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as runtimeApi from '@za38.03/agent-ui-runtime/plugin-api';
import type { ConversationToolCallProps } from '@za38.03/agent-ui-runtime/plugin-api';
import { useConversation, useConversationCanAnswerToolCall, useLocale } from '@za38.03/agent-ui-plugins';
import {
  createA2uiRenderer,
  createA2uiReadOnlyRenderer,
  hasA2uiControls,
  hasA2uiMixedInputs,
  type A2uiComponents,
} from '@za38.03/agent-ui-plugins/generative-ui';

type ActionHook = () => (action: Readonly<Record<string, unknown>>) => void;
type AvailabilityHook = (toolCallId: string, artifact: unknown) => boolean;
// Runtime packages are independently versioned. Reflection keeps a missing optional export loadable.
function readRuntimeExport(name: string): unknown {
  return Reflect.get(runtimeApi, name);
}
const rawActionHook = readRuntimeExport('useConversationA2uiAction');
const rawAvailabilityHook = readRuntimeExport('useConversationA2uiActionAvailable');
const actionHook: ActionHook | undefined =
  typeof rawActionHook === 'function' ? (rawActionHook as ActionHook) : undefined;
const availabilityHook: AvailabilityHook | undefined =
  typeof rawAvailabilityHook === 'function' ? (rawAvailabilityHook as AvailabilityHook) : undefined;

export interface A2uiPluginProps extends ConversationToolCallProps {
  components?: A2uiComponents;
  readOnly?: boolean;
}

function ReadOnlyA2ui(props: A2uiPluginProps) {
  const messages = useLocale('a2ui');
  const render = useMemo(() => createA2uiReadOnlyRenderer(props.components), [props.components]);
  return (
    <div>
      {hasA2uiControls(props) && <p role='status'>{messages.readOnly}</p>}
      <div className='agent-ui-a2ui'>{render(props)}</div>
    </div>
  );
}

function InteractiveA2ui(props: A2uiPluginProps & { useAction: ActionHook; useAvailability: AvailabilityHook }) {
  const sendAction = props.useAction();
  const live = props.useAvailability(props.toolCallId, props.artifact);
  const conversation = useConversation();
  const running = useConversation((state) => state.thread.isRunning);
  const canAnswer = useConversationCanAnswerToolCall();
  const messages = useLocale('a2ui');
  const [failed, setFailed] = useState(false);
  const submitted = useRef(false);
  const mixed = hasA2uiMixedInputs(
    { toolCallId: props.toolCallId, artifact: props.artifact, args: props.args },
    props.components,
  );
  const enabled = live && !mixed && canAnswer && !running;
  const latest = useRef({ enabled, toolCallId: props.toolCallId, artifact: props.artifact });
  latest.current = { enabled, toolCallId: props.toolCallId, artifact: props.artifact };
  useEffect(() => {
    if (!running) submitted.current = false;
  }, [running]);
  const submit = useCallback(
    (action: Readonly<Record<string, unknown>>) => {
      const snapshot = conversation.getSnapshot();
      const current = latest.current;
      if (
        !current.enabled ||
        submitted.current ||
        snapshot.isRunning ||
        !snapshot.messages.some((message) =>
          message.content.some(
            (part) =>
              part.type === 'tool-call' && part.toolCallId === current.toolCallId && part.artifact === current.artifact,
          ),
        )
      )
        return;
      submitted.current = true;
      setFailed(false);
      try {
        sendAction(action);
      } catch {
        submitted.current = false;
        setFailed(true);
      }
      // A rejected or cancelled pre-request attempt may never enter a running state.
      queueMicrotask(() => {
        if (!conversation.getSnapshot().isRunning) submitted.current = false;
      });
    },
    [conversation, sendAction],
  );
  const render = useMemo(() => createA2uiRenderer(props.components, submit), [props.components, submit]);
  const readOnly = useMemo(() => createA2uiReadOnlyRenderer(props.components), [props.components]);
  return (
    <div>
      {mixed && <p role='status'>{messages.mixedInputs}</p>}
      {!live && !mixed && hasA2uiControls(props) && <p role='status'>{messages.readOnly}</p>}
      {failed && <p role='alert'>{messages.actionFailed}</p>}
      <div className='agent-ui-a2ui'>{mixed ? readOnly(props) : render(props, enabled)}</div>
    </div>
  );
}

/** Display and operate a Surface in the existing message and conversation scope. */
export function CanonicalA2ui(props: A2uiPluginProps) {
  return actionHook && availabilityHook && !props.readOnly ? (
    <InteractiveA2ui {...props} useAction={actionHook} useAvailability={availabilityHook} />
  ) : (
    <ReadOnlyA2ui {...props} />
  );
}
