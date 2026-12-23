import { useCreatorLocale, DEFAULT_CREATOR_MESSAGES, type CreatorLocaleMessages } from "./i18n/locale.js";
import {
  CREATOR_WORKSPACE_API_PATH,
  type CreatorProjectIssue,
  type CreatorProjectSetupValidation,
  type CreatorSetupContext,
  type CreatorWorkspaceInitializeInput,
  type CreatorWorkspacePublicState,
  type CreatorWorkspaceSetupInfo,
} from "../workspace/types.js";

interface CreatorWorkspaceApiErrorBody {
  code?: string;
  error?: string;
  details?: CreatorProjectIssue[];
}

export class CreatorWorkspaceRequestError extends Error {
  readonly code: string | undefined;
  readonly details: readonly CreatorProjectIssue[] | undefined;
  readonly status: number | undefined;

  constructor(message: string, body: CreatorWorkspaceApiErrorBody, status?: number) {
    super(message);
    this.name = "CreatorWorkspaceRequestError";
    this.code = body.code;
    this.details = body.details;
    this.status = status;
  }
}

async function readWorkspaceJson(response: Response, localeMessages: CreatorLocaleMessages): Promise<unknown> {
  try {
    if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) throw new Error();
    return await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new CreatorWorkspaceRequestError(localeMessages.errors.workspaceResponseInvalid, {
      code: "CREATOR_WORKSPACE_RESPONSE_INVALID",
    }, response.status);
  }
}

async function workspaceFetch<T>(route: string, body?: unknown, signal?: AbortSignal, localeMessages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES): Promise<T> {
  const response = await fetch(`${CREATOR_WORKSPACE_API_PATH}${route}`, {
    cache: "no-store",
    ...(body === undefined ? {} : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    ...(signal === undefined ? {} : { signal }),
  });
  const result = await readWorkspaceJson(response, localeMessages);
  if (!response.ok) {
    const error = typeof result === "object" && result !== null
      ? result as CreatorWorkspaceApiErrorBody
      : {};
    throw new CreatorWorkspaceRequestError(error.error ?? localeMessages.errors.workspaceRequestFailed, error, response.status);
  }
  return result as T;
}

export const getWorkspaceState = (localeMessages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES, signal?: AbortSignal) => workspaceFetch<CreatorWorkspacePublicState>("", undefined, signal, localeMessages);
export const selectWorkspaceProject = (projectRoot: string, localeMessages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES, signal?: AbortSignal) =>
  workspaceFetch<CreatorWorkspacePublicState>("/select", { projectRoot }, signal, localeMessages);
export const chooseWorkspaceProject = (localeMessages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES) =>
  workspaceFetch<CreatorWorkspacePublicState | { readonly status: "cancelled" }>("/choose-directory", {}, undefined, localeMessages);
export const clearWorkspaceProject = (localeMessages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES) =>
  workspaceFetch<CreatorWorkspacePublicState>("/clear", {}, undefined, localeMessages);
export const refreshWorkspaceProject = (localeMessages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES) =>
  workspaceFetch<CreatorWorkspacePublicState>("/refresh", {}, undefined, localeMessages);
export const getWorkspaceSetup = (signal?: AbortSignal, localeMessages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES, context?: CreatorSetupContext) =>
  workspaceFetch<CreatorWorkspaceSetupInfo>(context ? `/setup?${new URLSearchParams({ ...context })}` : "/setup", undefined, signal, localeMessages);
export const validateWorkspaceSetup = (input: CreatorWorkspaceInitializeInput, signal?: AbortSignal, localeMessages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES) =>
  workspaceFetch<CreatorProjectSetupValidation>("/setup/validate", input, signal, localeMessages);
export const initializeWorkspaceProjectRequest = (input: CreatorWorkspaceInitializeInput, localeMessages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES) =>
  workspaceFetch<CreatorWorkspacePublicState>("/initialize", input, undefined, localeMessages);

export async function executeCreatorCommand(workspaceId: string, request: import("../commands/types.js").CreatorCommandExecuteRequest, localeMessages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES) {
  const response = await fetch("/__creator/commands/execute", {
    method: "POST", headers: { "Content-Type": "application/json", "x-agent-ui-workspace-id": workspaceId },
    body: JSON.stringify(request),
  });
  const result = await readWorkspaceJson(response, localeMessages);
  if (!response.ok) throw new CreatorWorkspaceRequestError(localeMessages.commands.failed,
    typeof result === "object" && result !== null ? result : {});
  return result as import("../commands/types.js").CreatorCommandResult;
}

export const buildCompatibilityProjectRequest = (messages: CreatorLocaleMessages = DEFAULT_CREATOR_MESSAGES) => workspaceFetch<unknown>("/integration/build", {}, undefined, messages);
