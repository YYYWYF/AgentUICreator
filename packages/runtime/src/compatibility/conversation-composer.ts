import type { ThreadComposerState, ThreadRuntime } from "@assistant-ui/core";
import type { AgentComposerController, AgentComposerRunConfig, AgentComposerSnapshot } from "../composer.js";

export function createConversationComposer(thread: ThreadRuntime, options: {
  assertAvailable(): void;
  setRunConfig?(config: AgentComposerRunConfig): void;
}): AgentComposerController {
  const native = thread.composer;
  let previous: ThreadComposerState | undefined;
  let snapshot: AgentComposerSnapshot | undefined;
  const target = () => { options.assertAvailable(); return native; };
  return {
    getSnapshot() {
      const current = target().getState();
      const state = thread.getState();
      const disabled = state.isDisabled || current.dictation?.inputDisabled === true;
      const canSend = current.canSend && !state.isRunning;
      if (!snapshot || previous !== current || snapshot.isRunning !== state.isRunning ||
        snapshot.attachmentsEnabled !== state.capabilities.attachments || snapshot.disabled !== disabled || snapshot.canSend !== canSend) {
        previous = current;
        snapshot = { ...current, isRunning: state.isRunning, attachmentsEnabled: state.capabilities.attachments, disabled, canSend };
      }
      return snapshot;
    },
    subscribe(listener) {
      const stopComposer = target().subscribe(listener);
      const stopThread = thread.subscribe(listener);
      return () => { stopComposer(); stopThread(); };
    },
    setText: (text, config) => target().setText(text, config),
    setQuote: quote => target().setQuote(quote),
    setRunConfig: config => { options.assertAvailable(); if (options.setRunConfig) options.setRunConfig(config); else native.setRunConfig(config); },
    addAttachment: input => target().addAttachment(input),
    removeAttachment: id => {
      const composer = target();
      const index = composer.getState().attachments.findIndex(attachment => attachment.id === id);
      if (index < 0) return Promise.reject(new Error("AGENT_UI_COMPOSER_ATTACHMENT_NOT_FOUND"));
      return composer.getAttachmentByIndex(index).remove();
    },
    clearAttachments: () => target().clearAttachments(),
    reset: () => target().reset(),
    startDictation: () => target().startDictation(),
    stopDictation: () => target().stopDictation(),
  };
}

/** Resolves the current target at call time; async native operations retain that target. */
export function createComposerProxy(getTarget: () => AgentComposerController, watchTarget?: {
  read(): AgentComposerController | undefined;
  subscribe(listener: () => void): () => void;
}): AgentComposerController {
  return {
    getSnapshot: () => getTarget().getSnapshot(),
    subscribe(listener) {
      if (!watchTarget) return getTarget().subscribe(listener);
      let current: AgentComposerController | undefined;
      let stopCurrent: (() => void) | undefined;
      const update = () => {
        const next = watchTarget.read();
        if (next !== current) { stopCurrent?.(); current = next; stopCurrent = next?.subscribe(listener); }
        listener();
      };
      const stopTarget = watchTarget.subscribe(update);
      update();
      return () => { stopTarget(); stopCurrent?.(); };
    },
    setText: (text, options) => getTarget().setText(text, options),
    setQuote: quote => getTarget().setQuote(quote),
    setRunConfig: config => getTarget().setRunConfig(config),
    addAttachment: input => getTarget().addAttachment(input),
    removeAttachment: id => getTarget().removeAttachment(id),
    clearAttachments: () => getTarget().clearAttachments(),
    reset: () => getTarget().reset(),
    startDictation: () => getTarget().startDictation(),
    stopDictation: () => getTarget().stopDictation(),
  };
}
