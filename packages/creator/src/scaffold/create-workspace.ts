import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentUIMode } from "@za38.03/agent-ui-creator/bootstrap";
import { scaffoldReactAgentUIProject, type ScaffoldAgentUIConnection, type ScaffoldReactProjectInput } from "@za38.03/agent-ui-creator/project/dev";
import { readBackendChatEndpoint } from "./backend-config.js";

/** Write into the fresh directory reserved by the workspace. Return the
 * generated AG-UI endpoint, or the YAML the frontend derives it from. */
export interface BackendScaffoldAdapter {
  create(projectRoot: string): Promise<{ endpoint?: string; origin?: string; configPath?: string }>;
}

export interface WorkspaceLayout {
  projectRoot: string;
  frontend: { directory: "." | "frontend"; projectRoot: string; creatorConfigRoot: "." | ".." } | null;
  backend: { directory: "." | "backend"; projectRoot: string } | null;
}

/** Keep portable directory names separate from native filesystem paths. */
export function resolveWorkspaceLayout(root: string, frontend: boolean, backend: boolean, paths: Pick<typeof path, "resolve" | "join"> = path): WorkspaceLayout {
  const projectRoot = paths.resolve(root);
  const combined = frontend && backend;
  const frontendDirectory = combined ? "frontend" : ".";
  const backendDirectory = combined ? "backend" : ".";
  return {
    projectRoot,
    frontend: frontend ? { directory: frontendDirectory, projectRoot: paths.join(projectRoot, frontendDirectory), creatorConfigRoot: combined ? ".." : "." } : null,
    backend: backend ? { directory: backendDirectory, projectRoot: paths.join(projectRoot, backendDirectory) } : null,
  };
}

export interface CreateWorkspaceInput {
  projectRoot: string;
  frontend: "agent-ui" | "none";
  template: AgentUIMode;
  ystLogin?: ScaffoldReactProjectInput["ystLogin"];
  locale: "en-US" | "zh-CN";
  readme: string | ((layout: WorkspaceLayout) => string);
  backendConfigPath?: string;
  /** Frontend proxy origin when the backend is external or uses a custom port. */
  backendOrigin?: string;
}

export interface CreateWorkspaceDependencies {
  frontend?: typeof scaffoldReactAgentUIProject;
  backend?: BackendScaffoldAdapter;
}

export async function createWorkspace(input: CreateWorkspaceInput, dependencies: CreateWorkspaceDependencies = {}) {
  if (input.ystLogin && (input.frontend === "none" || input.template !== "platform")) throw new Error("YST_STANDALONE_REQUIRED");
  if (input.frontend === "none" && !dependencies.backend) throw new Error("ZA38_NO_TEMPLATE");
  const layout = resolveWorkspaceLayout(input.projectRoot, input.frontend === "agent-ui", Boolean(dependencies.backend));
  // Validate an explicitly supplied configuration before creating any files.
  const configuredEndpoint = input.backendConfigPath ? await readBackendChatEndpoint(input.backendConfigPath) : undefined;
  const root = layout.projectRoot;
  // Exclusive directory creation protects existing projects, including symlinks.
  await mkdir(root);
  if (layout.backend && layout.backend.directory !== ".") await mkdir(layout.backend.projectRoot);
  const backend = layout.backend ? await dependencies.backend!.create(layout.backend.projectRoot) : undefined;
  const backendEndpoint = backend?.endpoint ?? (backend?.configPath ? await readBackendChatEndpoint(backend.configPath) : undefined);
  const endpoint = configuredEndpoint ?? backendEndpoint;
  const origin = backend?.origin ?? input.backendOrigin;
  const connection: ScaffoldAgentUIConnection | undefined = endpoint ? { endpoint, ...(origin ? { origin } : {}) } : undefined;
  let frontend: Awaited<ReturnType<typeof scaffoldReactAgentUIProject>> | undefined;
  if (layout.frontend) {
    const frontendInput: ScaffoldReactProjectInput = {
      projectRoot: layout.frontend.projectRoot, mode: input.template,
      locale: input.locale, creatorConfigRoot: layout.frontend.creatorConfigRoot,
      ...(layout.frontend.directory === "." ? { projectRootCreated: true } : {}),
      ...(connection ? { connection } : {}),
      ...(input.ystLogin ? { ystLogin: input.ystLogin } : {}),
    };
    frontend = await (dependencies.frontend ?? scaffoldReactAgentUIProject)(frontendInput);
  }
  await mkdir(path.join(root, ".agent-ui"), { recursive: true });
  await writeFile(path.join(root, ".agent-ui", "workspace.json"), JSON.stringify({
    schemaVersion: 1,
    frontend: layout.frontend ? { type: "agent-ui", directory: layout.frontend.directory, template: input.template } : null,
    backend: layout.backend ? { directory: layout.backend.directory } : null,
  }, null, 2) + "\n", { flag: "wx" });
  // A standalone Host/backend may supply these files; preserve its originals.
  const readme = typeof input.readme === "function" ? input.readme(layout) : input.readme;
  const rootFiles: readonly (readonly [string, string])[] = [[".gitignore", "**/node_modules/\n**/dist/\n**/.env.local\n**/.env.*.local\n**/.agent-ui/creator/\n**/.agent-ui/operator/\n"], ["README.md", readme]];
  for (const [name, content] of rootFiles) {
    try { await writeFile(path.join(root, name), content, { flag: "wx" }); }
    catch (error) { if (!(error && typeof error === "object" && "code" in error && error.code === "EEXIST")) throw error; }
  }
  return { projectRoot: root, frontend, backend: layout.backend ? { projectRoot: layout.backend.projectRoot } : undefined, chatEndpoint: endpoint ?? "/chat-agui" };
}
