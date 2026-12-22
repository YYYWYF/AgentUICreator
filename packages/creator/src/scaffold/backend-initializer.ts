import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { BackendScaffoldAdapter } from "./create-workspace.js";
import type { PythonInstallation } from "./python-environment.js";

export const DEFAULT_BACKEND_ORIGIN = "http://127.0.0.1:8080";
/** The template project serves AG-UI v2 at the Agent root. */
export const DEFAULT_BACKEND_ENDPOINT = "/chat-agui";

export class BackendInitializationError extends Error {
  constructor(readonly output: string) {
    super("ZA38_BACKEND_CREATE_FAILED");
    this.name = "BackendInitializationError";
  }
}

const execute = promisify(execFile);

/** Run the installed backend CLI in the detected interpreter. Module invocation
 * avoids the untrusted console-script name shared with the legacy package. */
export function createBackendScaffoldAdapter(python: PythonInstallation, origin = DEFAULT_BACKEND_ORIGIN): BackendScaffoldAdapter {
  return {
    async create(projectRoot) {
      try {
        await execute(python.executable, ["-m", "za38_02_agent_core_cli", "init", projectRoot], {
          cwd: projectRoot,
          encoding: "utf8",
          windowsHide: true,
          timeout: 120_000,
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
      return { endpoint: DEFAULT_BACKEND_ENDPOINT, origin };
    },
  };
}
