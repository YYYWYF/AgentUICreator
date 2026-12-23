import type { CreatorProcessManager } from "../CreatorProcessManager.js";

export const CREATOR_WORKSPACE_API_PATH = "/__agent-ui/creator/workspace";
export const CREATOR_WORKSPACE_ID_HEADER = "x-agent-ui-workspace-id";

export interface CreatorWorkspaceDescriptor {
  readonly id: string;
  readonly projectRoot: string;
  readonly hostProjectRoot?: string;
  readonly hostFramework?: "vue" | "react" | "html" | "legacy";
  readonly producerRoot?: string;
  readonly name: string;
  readonly displayPath: string;
}

export interface CreatorProjectIssue {
  readonly code: string;
  readonly message: string;
  readonly severity?: "error" | "warning";
}

export const CREATOR_PROJECT_MODES = ["assistant", "embedded", "platform"] as const;
export type CreatorProjectMode = (typeof CREATOR_PROJECT_MODES)[number];

export type CreatorSetupIntegration = "react" | "bridge";

export interface CreatorSetupContext {
  readonly workspaceId?: string;
  readonly runtimeReactVersion?: string;
}

export interface CreatorWorkspaceInitializeInput extends CreatorSetupContext {
  readonly integration?: CreatorSetupIntegration;
  readonly mode: CreatorProjectMode;
  readonly sourceRoot: string;
  readonly planId?: string;
}

export interface CreatorProjectSetupValidation {
  readonly dependencyPlan?: {
    readonly id: string;
    readonly projectRoot: string;
    readonly packageJsonPath: string;
    readonly manager: "npm" | "pnpm" | "yarn" | "bun";
    readonly dependencies: Record<string, string>;
    readonly devDependencies: Record<string, string>;
    readonly installCommand: string;
    readonly installRequired: boolean;
    readonly packages: readonly { readonly name: string; readonly required: readonly string[]; readonly version: string; readonly action: "install" | "reuse" }[];
  } | undefined;
  readonly compatibilityPlan?: {
    readonly id: string;
    readonly manager: "npm" | "pnpm" | "yarn" | "bun";
    readonly producerRoot: string;
    readonly sourcePlugins?: readonly string[];
    readonly dependencies: Record<string,string>;
    readonly devDependencies: Record<string,string>;
    readonly advisories?: readonly { readonly name: string; readonly version: string; readonly required: string }[];
  } | undefined;
  readonly valid: boolean;
  readonly sourceRoot: {
    readonly normalized: string;
    readonly absolutePath?: string;
    readonly parentExists: boolean;
    readonly targetState: "missing" | "empty" | "managed" | "occupied";
  };
  readonly issues: readonly CreatorProjectIssue[];
}

export interface CreatorWorkspaceSetupInfo {
  readonly requiresIntegrationChoice?: boolean;
  readonly hostFramework?: "vue" | "react" | "html" | "legacy";
  readonly suggestedSourceRoot: string;
  readonly modes: readonly { readonly id: CreatorProjectMode; readonly title: string; readonly description: string }[];
}

export interface CreatorProjectConfig {
  readonly mode: CreatorProjectMode;
  readonly sourceRoot: string;
}

export type CreatorProjectInspection =
  | { readonly status: "uninitialized" }
  | { readonly status: "ready"; readonly projectConfig: CreatorProjectConfig; readonly paths: { readonly sourceRoot: string }; readonly warnings?: readonly CreatorProjectIssue[] }
  | { readonly status: "broken"; readonly issues: CreatorProjectIssue[];
      readonly repairContext?: { readonly projectConfig: CreatorProjectConfig; readonly paths: { readonly sourceRoot: string } } };

export type CreatorRuntimeState =
  | { readonly status: "stopped" | "starting" | "ready" }
  | { readonly status: "unavailable"; readonly code: string; readonly message: string };

export type CreatorWorkspaceState =
  | { readonly status: "none" }
  | { readonly status: "uninitialized"; readonly workspace: CreatorWorkspaceDescriptor }
  | { readonly status: "ready"; readonly workspace: CreatorWorkspaceDescriptor; readonly project: CreatorProjectConfig; readonly runtime: CreatorRuntimeState; readonly warnings?: readonly CreatorProjectIssue[] }
  | { readonly status: "broken"; readonly workspace: CreatorWorkspaceDescriptor; readonly issues: CreatorProjectIssue[] };

export type CreatorWorkspacePublicState =
  | { readonly status: "none" }
  | { readonly status: "uninitialized"; readonly workspace: Omit<CreatorWorkspaceDescriptor, "projectRoot"> }
  | { readonly status: "ready"; readonly workspace: Omit<CreatorWorkspaceDescriptor, "projectRoot">; readonly project: CreatorProjectConfig; readonly runtime: CreatorRuntimeState; readonly warnings?: readonly CreatorProjectIssue[] }
  | { readonly status: "broken"; readonly workspace: Omit<CreatorWorkspaceDescriptor, "projectRoot">; readonly issues: CreatorProjectIssue[] };

export function publicWorkspaceState(state: CreatorWorkspaceState): CreatorWorkspacePublicState {
  if (state.status === "none") return state;
  const { projectRoot: _projectRoot, ...workspace } = state.workspace;
  if (state.status === "ready") {
    return { status: state.status, workspace, project: state.project, runtime: state.runtime, ...(state.warnings === undefined ? {} : { warnings: state.warnings }) };
  }
  if (state.status === "broken") return { status: "broken", workspace, issues: state.issues };
  return { status: "uninitialized", workspace };
}

export type CreatorRuntimeManagerFactory = (projectRoot: string) => CreatorProcessManager;
