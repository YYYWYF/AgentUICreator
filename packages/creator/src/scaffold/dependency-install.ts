import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { signalProcessTree } from "../processTree.js";

export type DependencyInstallStatus = "installed" | "missing" | "failed" | "cancelled";
export interface InstallInvocation {
  command: string;
  args: string[];
}

const INSTALL_TIMEOUT_MS = 15 * 60_000;
const WINDOWS_EXECUTABLE_EXTENSIONS = new Set([".com", ".exe", ".cmd", ".bat"]);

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

function readWindowsEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const direct = env[name];
  if (direct !== undefined) return direct;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

function isFile(filePath: string): boolean {
  try { return statSync(filePath).isFile(); }
  catch { return false; }
}

/** Resolve pnpm on Windows PATH so a missing binary reports "missing" instead of failing inside cmd.exe. */
function resolveWindowsPnpm(env: NodeJS.ProcessEnv, fileExists: (filePath: string) => boolean): string | undefined {
  const rawPath = readWindowsEnv(env, "PATH");
  if (!rawPath) return undefined;
  const entries = rawPath.split(";").map(entry => entry.trim().replace(/^"(.*)"$/u, "$1")).filter(Boolean);
  const rawExt = readWindowsEnv(env, "PATHEXT");
  const parsed = (rawExt ? rawExt.split(";") : [".COM", ".EXE", ".BAT", ".CMD"])
    .map(ext => ext.trim().toLowerCase())
    .filter(ext => WINDOWS_EXECUTABLE_EXTENSIONS.has(ext));
  const ordered: string[] = [];
  for (const ext of [...parsed, ".exe", ".cmd", ".bat"]) {
    if (!ordered.includes(ext)) ordered.push(ext);
  }
  for (const dir of entries) {
    for (const ext of ordered) {
      const candidate = path.win32.join(dir, `pnpm${ext}`);
      if (fileExists(candidate)) return candidate;
    }
  }
  return undefined;
}

/** Prefer pnpm's inherited entry. Only fixed tokens go through cmd for Windows shims. */
export function frontendInstallInvocation(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  fileExists: (filePath: string) => boolean = isFile,
): InstallInvocation | undefined {
  const entry = env.npm_execpath;
  const name = entry && (platform === "win32" ? path.win32 : path.posix).basename(entry);
  if (entry && name && /^pnpm(?:[.-].*)?\.(?:c?js|mjs)$/iu.test(name)) {
    return { command: process.execPath, args: [entry, "install"] };
  }
  if (platform === "win32") {
    if (entry && name?.toLowerCase() === "pnpm.exe") return { command: entry, args: ["install"] };
    const resolved = resolveWindowsPnpm(env, fileExists);
    if (!resolved) return undefined;
    if (!/\.(?:bat|cmd)$/iu.test(resolved)) return { command: resolved, args: ["install"] };
    return { command: readWindowsEnv(env, "ComSpec") || "cmd.exe", args: ["/d", "/c", "pnpm", "install"] };
  }
  return { command: "pnpm", args: ["install"] };
}

export async function installFrontendDependencies(projectRoot: string): Promise<DependencyInstallStatus> {
  const invocation = frontendInstallInvocation();
  if (!invocation) return "missing";
  return run(invocation.command, invocation.args, projectRoot);
}
