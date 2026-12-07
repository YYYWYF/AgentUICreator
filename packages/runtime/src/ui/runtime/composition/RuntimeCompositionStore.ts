import type { ConversationToolkit } from "../../../plugin-api/index.js";
import type { AppUIModel } from "../../framework/contracts/app-ui-model.js";
import type { AppUIRuntimeModel } from "../../framework/contracts/app-ui-runtime-model.js";
import type { PluginCompositionCatalog } from "../../framework/contracts/app-ui-composition.js";
import { sha256Text } from "../diagnostics/app-ui-model-hash.js";
import type { PluginRegistry } from "../plugins/PluginRegistry.js";
import { resolvePluginConversationToolkit } from "../plugins/plugin-conversation-toolkit.js";
import type { PluginCapabilityCatalog } from "./PluginCapabilityCatalog.js";
import { buildRuntimeComposition } from "./RuntimeCompositionBuilder.js";

export interface CompositionRevisionDescriptor {
  transactionId: string;
  appUIModelHash: string;
  appUIModelJsonHash?: string | undefined;
  capabilityCatalogRevision: string;
}

export interface RuntimeCompositionSnapshot<TState = unknown> {
  conversationToolkit: ConversationToolkit;
  revision: string;
  transactionId?: string | undefined;
  appUIModelHash: string;
  capabilityCatalogRevision: string;
  publishedAt: string;
  appUIModel: AppUIModel;
  capabilityCatalog: PluginCapabilityCatalog<TState>;
  activeRegistry: PluginRegistry<TState>;
  compositionCatalog: PluginCompositionCatalog;
  runtimeModel: AppUIRuntimeModel;
}

export interface CandidateCompositionDiagnostic {
  revision: string;
  appUIModelHash?: string | undefined;
  capabilityCatalogRevision: string;
  occurredAt: string;
  status: "error" | "resolved";
  errorMessage?: string | undefined;
}

export interface RuntimeCompositionCandidate<TState = unknown> {
  baseConversationToolkit?: ConversationToolkit | undefined;
  appUIModelSource: string;
  capabilityCatalog: PluginCapabilityCatalog<TState>;
  capabilityCatalogRevision: string;
  revisionDescriptorSource?: string | undefined;
}

export interface RuntimeCompositionStore<TState = unknown> {
  getSnapshot(): RuntimeCompositionSnapshot<TState> | undefined;
  getCandidateDiagnostic(): CandidateCompositionDiagnostic | undefined;
  subscribe(listener: () => void): () => void;
  subscribeDiagnostics(listener: () => void): () => void;
  stageCandidate(candidate: RuntimeCompositionCandidate<TState>): void;
}

function parseRevisionDescriptor(
  source: string | undefined,
): CompositionRevisionDescriptor | undefined {
  if (source === undefined) return undefined;
  const value = JSON.parse(source) as Record<string, unknown>;
  if (
    typeof value.transactionId !== "string" ||
    typeof value.appUIModelHash !== "string" ||
    !/^[a-f0-9]{64}$/u.test(value.appUIModelHash) ||
    (value.appUIModelJsonHash !== undefined &&
      (typeof value.appUIModelJsonHash !== "string" || !/^[a-f0-9]{64}$/u.test(value.appUIModelJsonHash))) ||
    typeof value.capabilityCatalogRevision !== "string" ||
    !/^[a-f0-9]{64}$/u.test(value.capabilityCatalogRevision)
  ) {
    throw new Error("The CompositionRevision descriptor is invalid.");
  }
  return {
    transactionId: value.transactionId,
    appUIModelHash: value.appUIModelHash,
    appUIModelJsonHash: value.appUIModelJsonHash as string | undefined,
    capabilityCatalogRevision: value.capabilityCatalogRevision,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class TransactionalRuntimeCompositionStore<TState = unknown>
  implements RuntimeCompositionStore<TState> {
  #published: RuntimeCompositionSnapshot<TState> | undefined;
  #diagnostic: CandidateCompositionDiagnostic | undefined;
  #generation = 0;
  #hasStaged = false;
  #lastDescriptorTransactionId: string | undefined;
  #pendingTransactionId: string | undefined;
  #lastCandidate: RuntimeCompositionCandidate<TState> | undefined;
  #publishedCandidate: RuntimeCompositionCandidate<TState> | undefined;
  readonly #listeners = new Set<() => void>();
  readonly #diagnosticListeners = new Set<() => void>();

  constructor(previousSnapshot?: RuntimeCompositionSnapshot<TState>) {
    this.#published = previousSnapshot;
  }

  getSnapshot = (): RuntimeCompositionSnapshot<TState> | undefined =>
    this.#published;

  getCandidateDiagnostic = (): CandidateCompositionDiagnostic | undefined =>
    this.#diagnostic;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  subscribeDiagnostics = (listener: () => void): (() => void) => {
    this.#diagnosticListeners.add(listener);
    return () => this.#diagnosticListeners.delete(listener);
  };

  stageCandidate(candidate: RuntimeCompositionCandidate<TState>): void {
    const previous = this.#lastCandidate;
    if (previous !== undefined &&
        previous.appUIModelSource === candidate.appUIModelSource &&
        previous.revisionDescriptorSource === candidate.revisionDescriptorSource &&
        previous.capabilityCatalog === candidate.capabilityCatalog &&
        previous.capabilityCatalogRevision === candidate.capabilityCatalogRevision &&
        previous.baseConversationToolkit === candidate.baseConversationToolkit &&
        previous === this.#publishedCandidate) return;
    // Remounting an owner with the same inputs must not publish a second
    // registry and revoke a live session. Failed candidates remain retryable.
    const staged = { ...candidate };
    this.#lastCandidate = staged;
    const generation = ++this.#generation;
    void this.#buildAndPublish(staged, generation);
  }

  async #buildAndPublish(
    candidate: RuntimeCompositionCandidate<TState>,
    generation: number,
  ): Promise<void> {
    let appUIModelHash: string | undefined;
    let candidateRevision = `candidate:${generation}`;
    try {
      appUIModelHash = await sha256Text(candidate.appUIModelSource);
      if (generation !== this.#generation) return;

      const descriptor = parseRevisionDescriptor(
        candidate.revisionDescriptorSource,
      );
      const descriptorTransactionId = descriptor?.transactionId;
      const descriptorChanged =
        this.#hasStaged &&
        descriptorTransactionId !== undefined &&
        descriptorTransactionId !== this.#lastDescriptorTransactionId;
      this.#hasStaged = true;
      this.#lastDescriptorTransactionId = descriptorTransactionId;
      if (descriptorChanged) {
        this.#pendingTransactionId = descriptorTransactionId;
      }

      const descriptorMatches =
        descriptor !== undefined &&
        (descriptor.appUIModelHash === appUIModelHash ||
          (descriptor.appUIModelJsonHash !== undefined && descriptor.appUIModelJsonHash ===
            await sha256Text(JSON.stringify(JSON.parse(candidate.appUIModelSource))))) &&
        descriptor.capabilityCatalogRevision ===
          candidate.capabilityCatalogRevision;
      if (generation !== this.#generation) return;
      if (
        this.#pendingTransactionId !== undefined &&
        (!descriptorMatches ||
          descriptor?.transactionId !== this.#pendingTransactionId)
      ) {
        return;
      }
      if (
        descriptorMatches &&
        descriptor?.transactionId === this.#pendingTransactionId
      ) {
        this.#pendingTransactionId = undefined;
      }

      const previous = this.#published;
      const previousCandidate = this.#publishedCandidate;
      if (previous && previousCandidate &&
          previousCandidate.appUIModelSource === candidate.appUIModelSource &&
          previousCandidate.revisionDescriptorSource === candidate.revisionDescriptorSource &&
          previousCandidate.capabilityCatalog === candidate.capabilityCatalog &&
          previousCandidate.capabilityCatalogRevision === candidate.capabilityCatalogRevision) {
        // Tool renderers are presentation. Fresh Host callbacks do not replace plugin services or the conversation.
        candidateRevision = previous.revision;
        const conversationToolkit = resolvePluginConversationToolkit(previous.runtimeModel,
          previous.activeRegistry, candidate.baseConversationToolkit);
        this.#publish({ ...previous, conversationToolkit }, candidate);
        return;
      }

      const built = await buildRuntimeComposition(candidate);
      if (generation !== this.#generation) return;
      appUIModelHash = descriptorMatches ? descriptor.appUIModelHash : built.appUIModelHash;
      const transactionId = descriptorMatches
        ? descriptor.transactionId
        : undefined;
      candidateRevision = transactionId ??
        `manual:${appUIModelHash}:${candidate.capabilityCatalogRevision}`;
      const published: RuntimeCompositionSnapshot<TState> = {
        conversationToolkit: built.conversationToolkit,
        revision: candidateRevision,
        ...(transactionId === undefined ? {} : { transactionId }),
        appUIModelHash,
        capabilityCatalogRevision: candidate.capabilityCatalogRevision,
        publishedAt: new Date().toISOString(),
        appUIModel: built.appUIModel,
        capabilityCatalog: candidate.capabilityCatalog,
        activeRegistry: built.activeRegistry,
        compositionCatalog: built.compositionCatalog,
        runtimeModel: built.runtimeModel,
      };
      if (generation !== this.#generation) return;
      this.#publish(published, candidate);
    } catch (error) {
      if (generation !== this.#generation) return;
      this.#setDiagnostic({
        revision: candidateRevision,
        ...(appUIModelHash === undefined ? {} : { appUIModelHash }),
        capabilityCatalogRevision: candidate.capabilityCatalogRevision,
        occurredAt: new Date().toISOString(),
        status: "error",
        errorMessage: errorMessage(error),
      });
    }
  }

  #publish(published: RuntimeCompositionSnapshot<TState>, candidate: RuntimeCompositionCandidate<TState>): void {
    this.#published = published;
    this.#publishedCandidate = candidate;
    this.#listeners.forEach((listener) => listener());
    this.#setDiagnostic({
      revision: published.revision,
      appUIModelHash: published.appUIModelHash,
      capabilityCatalogRevision: published.capabilityCatalogRevision,
      occurredAt: published.publishedAt,
      status: "resolved",
    });
  }

  #setDiagnostic(diagnostic: CandidateCompositionDiagnostic): void {
    this.#diagnostic = diagnostic;
    this.#diagnosticListeners.forEach((listener) => listener());
  }
}

export function createRuntimeCompositionStore<TState = unknown>(
  previousSnapshot?: RuntimeCompositionSnapshot<TState>,
): RuntimeCompositionStore<TState> {
  return new TransactionalRuntimeCompositionStore<TState>(previousSnapshot);
}
