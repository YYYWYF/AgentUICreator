import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { BackendScaffoldAdapter } from "./create-workspace.js";
import type { PythonInstallation } from "./python-environment.js";
import { BackendInitializationError, DEFAULT_BACKEND_ORIGIN } from "./backend-initializer.js";
import { chatEndpointForAgent } from "./backend-config.js";

export interface BackendSpecInput {
  specPath: string;
  agent: string;
  allowPlaintextSecrets?: boolean;
}

export interface BackendGenerateOptions {
  allowPlaintextSecrets?: boolean;
}

export type BackendGenerateExecutor = (python: PythonInstallation, specPath: string, projectRoot: string, options?: BackendGenerateOptions) => Promise<void>;

const execute = promisify(execFile);

/** Generate the backend project from the user's YAML. The workspace already
 * reserved this empty directory with an exclusive mkdir, so `--force` only
 * grants `generate` permission to write into that reserved directory. */
export const runBackendGenerate: BackendGenerateExecutor = async (python, specPath, projectRoot, options) => {
  const args = ["-m", "za38_02_agent_core_cli", "generate", specPath, "-o", projectRoot, "--force"];
  if (options?.allowPlaintextSecrets) args.push("--allow-plaintext-secrets");
  try {
    await execute(python.executable, args, {
      cwd: projectRoot,
      encoding: "utf8",
      windowsHide: true,
      timeout: 180_000,
      maxBuffer: 1_048_576,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    });
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string };
    const output = [failure.stdout, failure.stderr]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .join("\n")
      .trim();
    throw new BackendInitializationError(output);
  }
};

export function createBackendGenerateAdapter(
  python: PythonInstallation,
  input: BackendSpecInput,
  origin = DEFAULT_BACKEND_ORIGIN,
  generate: BackendGenerateExecutor = runBackendGenerate,
): BackendScaffoldAdapter {
  return {
    async create(projectRoot) {
      if (input.allowPlaintextSecrets) {
        await generate(python, input.specPath, projectRoot, { allowPlaintextSecrets: true });
      } else {
        await generate(python, input.specPath, projectRoot);
      }
      return { endpoint: chatEndpointForAgent(input.agent), origin };
    },
  };
}
