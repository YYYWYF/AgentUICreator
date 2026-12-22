import { spawn } from "node:child_process";
import path from "node:path";
import { signalProcessTree } from "../processTree.js";

export type DependencyInstallStatus = "installed" | "missing" | "failed" | "cancelled";

const INSTALL_TIMEOUT_MS = 15 * 60_000;

/** Stream output so long installs stay visible; the caller reports the result. */
function run(command: string, args: string[], cwd: string): Promise<DependencyInstallStatus> {
  return new Promise(resolve => {
    const child = spawn(command, args, {
      cwd,
      env: process.env,
      windowsHide: true,
      stdio: "inherit",
      shell: false,
      detached: process.platform !== "win32",
    });
    // A detached POSIX process group must not outlive a cancelled CLI.
    const interrupt = () => {
      signalProcessTree(child, true);
      settle("cancelled");
    };
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const settle = (status: DependencyInstallStatus) => {
      if (settled) return;
      settled = true;
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
      if (timer) clearTimeout(timer);
      resolve(status);
    };
    process.once("SIGINT", interrupt);
    process.once("SIGTERM", interrupt);
    child.once("error", error => settle((error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "failed"));
    child.once("close", code => settle(code === 0 ? "installed" : "failed"));
    timer = setTimeout(() => {
      signalProcessTree(child, true);
      settle("failed");
    }, INSTALL_TIMEOUT_MS);
  });
}

/** Reuse the checked interpreter family so uv does not download another Python. */
export async function installBackendDependencies(projectRoot: string, pythonVersion: string): Promise<DependencyInstallStatus> {
  return run("uv", ["sync", "--python", pythonVersion, "--no-python-downloads"], projectRoot);
}

/** Prefer pnpm's inherited entry. Only fixed tokens go through cmd for Windows shims. */
export function frontendInstallInvocation(platform = process.platform, env = process.env) {
  const entry = env.npm_execpath;
  const name = entry && (platform === "win32" ? path.win32 : path.posix).basename(entry);
  if (entry && name && /^pnpm(?:[.-].*)?\.(?:c?js|mjs)$/iu.test(name)) {
    return { command: process.execPath, args: [entry, "install"] };
  }
  if (platform === "win32") {
    if (entry && name?.toLowerCase() === "pnpm.exe") return { command: entry, args: ["install"] };
    return { command: env.ComSpec || "cmd.exe", args: ["/d", "/c", "pnpm", "install"] };
  }
  return { command: "pnpm", args: ["install"] };
}

export async function installFrontendDependencies(projectRoot: string): Promise<DependencyInstallStatus> {
  const { command, args } = frontendInstallInvocation();
  return run(command, args, projectRoot);
}
