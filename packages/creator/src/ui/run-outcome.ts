import { creatorRuntimeErrorMessage, extractCreatorErrorCode } from "./creatorRuntimeError.js";
import { formatLocaleMessage, type CreatorLocaleMessages } from "./i18n/locale.js";

export interface CreatorErrorPresentation {
  code?: string | undefined;
  headline: string;
  details: string[];
  content: string;
}

function readRunOutcome(metadata: unknown): {
  status: string;
  changeStatus: string;
  code?: string | undefined;
  lastToolName?: string | undefined;
  toolErrors: { toolName: string; reason?: unknown; code?: unknown }[];
} | null {
  const outcome = metadata && typeof metadata === "object" && "creatorRunOutcome" in metadata
    ? metadata.creatorRunOutcome
    : null;
  if (!outcome || typeof outcome !== "object" || !("status" in outcome) || !("changeStatus" in outcome)) {
    return null;
  }
  const record = outcome as Record<string, unknown>;
  const toolErrors = Array.isArray(record.toolErrors)
    ? record.toolErrors.filter(
        (error): error is { toolName: string; reason?: unknown; code?: unknown } =>
          typeof error === "object" && error !== null && typeof (error as Record<string, unknown>).toolName === "string",
      )
    : [];
  return {
    status: String(record.status),
    changeStatus: String(record.changeStatus),
    ...(typeof record.code === "string" && record.code.trim() ? { code: record.code.trim() } : {}),
    ...(typeof record.lastToolName === "string" ? { lastToolName: record.lastToolName } : {}),
    toolErrors,
  };
}

/** Render recorded facts; never infer project changes from the error message. */
export function creatorRunOutcomeText(metadata: unknown, fallback: string, messages: CreatorLocaleMessages): string {
  const outcome = readRunOutcome(metadata);
  if (!outcome) return fallback;
  const copy = messages.creatorRunOutcome;
  const parts = [outcome.status === "stopped" ? copy.stopped : copy.failed];
  if (outcome.changeStatus === "none") parts.push(copy.noChanges);
  else if (outcome.changeStatus === "committed") parts.push(copy.changesKept);
  else parts.push(copy.changesUnknown);
  if (outcome.lastToolName !== undefined) parts.push(formatLocaleMessage(copy.lastTool, outcome.lastToolName));
  for (const error of outcome.toolErrors) {
    parts.push(formatLocaleMessage(copy.toolError, error.toolName, String(error.reason ?? error.code ?? copy.unknownReason).slice(0, 400)));
  }
  if (outcome.status !== "stopped") parts.push(fallback);
  parts.push(copy.incomplete);
  return parts.join("\n");
}

/** Build a prominent error headline plus separated outcome facts while preserving raw error codes. */
export function formatCreatorErrorPresentation(params: {
  code?: string | undefined;
  message: string;
  metadata?: unknown;
  messages: CreatorLocaleMessages;
}): CreatorErrorPresentation {
  const { messages } = params;
  const outcome = readRunOutcome(params.metadata);
  const rawMessage = params.message.trim();
  const code = extractCreatorErrorCode(params.code || outcome?.code, rawMessage);
  const translated = code ? creatorRuntimeErrorMessage(code, rawMessage || code, messages) : rawMessage;
  const headline = translated || rawMessage || messages.creatorRunOutcome.failed;
  const details: string[] = [];

  if (outcome) {
    const copy = messages.creatorRunOutcome;
    if (outcome.changeStatus === "none") details.push(copy.noChanges);
    else if (outcome.changeStatus === "committed") details.push(copy.changesKept);
    else details.push(copy.changesUnknown);
    if (outcome.lastToolName !== undefined) {
      details.push(formatLocaleMessage(copy.lastTool, outcome.lastToolName));
    }
    for (const error of outcome.toolErrors) {
      details.push(formatLocaleMessage(copy.toolError, error.toolName, String(error.reason ?? error.code ?? copy.unknownReason).slice(0, 400)));
    }
    if (outcome.status !== "stopped" && rawMessage && rawMessage !== headline && rawMessage !== code) {
      details.push(rawMessage);
    }
    details.push(copy.incomplete);
  } else if (rawMessage && rawMessage !== headline && rawMessage !== code) {
    details.push(rawMessage);
  }

  return {
    ...(code ? { code } : {}),
    headline,
    details,
    content: [headline, ...details].join("\n"),
  };
}

/** Normalize both newly structured error items and legacy sessionStorage string-only errors for display. */
export function resolveDisplayedCreatorError(
  item: { content: string; errorCode?: string | undefined; errorHeadline?: string | undefined },
  messages: CreatorLocaleMessages,
): { code?: string | undefined; headline: string; details: string[] } {
  const lines = item.content.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  const code = extractCreatorErrorCode(item.errorCode, item.content);
  if (item.errorHeadline && item.errorHeadline.trim()) {
    const headline = item.errorHeadline.trim();
    const details = lines.filter((line, index) => !(index === 0 && line === headline));
    return { ...(code ? { code } : {}), headline, details };
  }
  const translated = code ? creatorRuntimeErrorMessage(code, "", messages) : "";
  if (translated) {
    const details = lines.filter(line => line !== translated && line !== code);
    return { ...(code ? { code } : {}), headline: translated, details };
  }
  const [first, ...rest] = lines;
  return {
    ...(code ? { code } : {}),
    headline: first || item.content || messages.creatorRunOutcome.failed,
    details: rest,
  };
}
