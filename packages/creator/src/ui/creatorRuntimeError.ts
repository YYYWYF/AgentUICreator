import type { CreatorLocaleMessages } from "./i18n/locale.js";

const GENERIC_ERROR_CODES = new Set([
  "CREATOR_RUN_FAILED",
  "CREATOR_ACP_RUN_FAILED",
  "INTERNAL_ERROR",
]);

const ERROR_CODE_IN_TEXT = /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/u;

const CREATOR_RUNTIME_ERROR_KEYS = {
  CREATOR_OPERATOR_RESTART_REQUIRED: "operatorRestartRequired",
  CREATOR_START_FAILED: "runtimeUnavailable",
  CREATOR_START_TIMEOUT: "runtimeUnavailable",
  CREATOR_HEALTH_INVALID: "runtimeUnavailable",
  CREATOR_RUN_NOT_FOUND: "runUnavailable",
  CREATOR_RUN_CURSOR_INVALID: "runUnavailable",
  CREATOR_RUN_CONNECTION_LOST: "runConnectionLost",
  PROVIDER_HTTP_485: "providerHttp485",
  PROVIDER_RATE_LIMITED: "providerRateLimited",
  PROVIDER_RETRY_EXHAUSTED: "providerRetryExhausted",
  PROVIDER_REQUEST_REJECTED: "providerRequestRejected",
  PROVIDER_FIRST_CHUNK_TIMEOUT: "providerFirstChunkTimeout",
  PROVIDER_OUTPUT_INTERRUPTED: "providerOutputInterrupted",
  EMPTY_MODEL_RESPONSE: "emptyModelResponse",
  TRANSCRIPT_RECORD_CONFLICT: "transcriptRecordConflict",
  THREAD_NOT_FOUND: "threadStateUnavailable",
  THREAD_NOT_RECOVERABLE: "threadStateUnavailable",
  THREAD_STORE_ERROR: "threadStateUnavailable",
  CONFIGURATION_ERROR: "modelConfigurationError",
  CREATOR_MODEL_CONFIGURATION_MISSING: "modelConfigurationError",
  CREATOR_MODEL_CONFIG_INVALID: "modelConfigurationError",
  CREATOR_ACP_AGENT_NOT_FOUND: "acpAgentNotFound",
  CREATOR_ACP_CONFIGURATION_INVALID: "acpAgentNotFound",
  CREATOR_ACP_HANDSHAKE_TIMEOUT: "acpHandshakeTimeout",
  CREATOR_ACP_PROCESS_EXITED: "acpProcessFailed",
  CREATOR_ACP_PROCESS_FAILED: "acpProcessFailed",
  CREATOR_ACP_CONNECTION_CLOSED: "acpProcessFailed",
  CREATOR_ACP_FRAME_INVALID: "acpProcessFailed",
  CREATOR_ACP_FRAME_TOO_LARGE: "acpProcessFailed",
  INTERNAL_ERROR: "agentInternalError",
  START_RUN_FAILED: "agentInternalError",
} as const;

export function extractCreatorErrorCode(
  code: string | undefined,
  message: string | undefined,
): string | undefined {
  const trimmedCode = code?.trim();
  const matchedInMessage = message ? ERROR_CODE_IN_TEXT.exec(message)?.[1] : undefined;
  if (trimmedCode && !GENERIC_ERROR_CODES.has(trimmedCode)) {
    return trimmedCode;
  }
  if (matchedInMessage) {
    return matchedInMessage;
  }
  return trimmedCode || undefined;
}

export function creatorRuntimeErrorMessage(
  code: string,
  fallback: string,
  messages: CreatorLocaleMessages,
): string {
  const effectiveCode = extractCreatorErrorCode(code, fallback) ?? code.trim();
  const key = CREATOR_RUNTIME_ERROR_KEYS[effectiveCode as keyof typeof CREATOR_RUNTIME_ERROR_KEYS];
  return key ? messages.creatorWorkbench[key] : fallback;
}
