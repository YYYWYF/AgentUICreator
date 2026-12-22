import { execFile, spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";

export interface PythonInvocation { command: string; args: readonly string[] }
export interface PythonInstallation extends PythonInvocation { version: readonly [number, number, number]; executable: string }
export type PythonEnvironment =
  | { status: "ready"; installation: PythonInstallation }
  | { status: "outdated"; installation: PythonInstallation }
  | { status: "missing" };
export type PythonProbe = (invocation: PythonInvocation) => Promise<string | undefined>;

export interface InspectPythonOptions {
  env?: NodeJS.ProcessEnv;
  /** Explicit interpreter path or command (e.g. from --python or ZA38_PYTHON). */
  explicitPython?: string;
  /** Override filesystem checks for testing PATH and directory discovery. */
  pathExists?: (filePath: string) => boolean;
}

const PROBE_MARKER = "__ZA38_PYTHON_PROBE__";
const PROBE_SCRIPT = `import json,sys; print("${PROBE_MARKER}" + json.dumps({"version":list(sys.version_info[:3]),"executable":sys.executable}))`;
const PYTHON_PROBE_TIMEOUT_MS = 10_000;
const UV_PROBE_TIMEOUT_MS = 15_000;
const PROBE_MAX_BUFFER = 64 * 1024;
/** The backend package requires Python 3.11 or newer. */
const MINIMUM_PYTHON_MINOR = 11;
const PYTHON_COMMAND_NAMES = ["python", "python3", "python3.14", "python3.13", "python3.12", "python3.11"] as const;
const PY_LAUNCHER_ARGS = ["-3.14", "-3.13", "-3.12", "-3.11", "-3"] as const;

function pathApi(platform: NodeJS.Platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

function readEnv(env: NodeJS.ProcessEnv, name: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== "win32") return env[name];
  const direct = env[name];
  if (direct !== undefined) return direct;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

function normalizePathKey(value: string, platform: NodeJS.Platform): string {
  return platform === "win32" ? value.toLowerCase() : value;
}

export function isWindowsBatchCommand(command: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32" && /\.(?:bat|cmd)$/iu.test(command);
}

/** Microsoft Store app-execution aliases are reparse stubs. Running an
 * uninstalled one can terminate the caller's process tree on Windows, so a
 * resolved alias never counts as an interpreter. */
export function isWindowsStoreAlias(resolved: string): boolean {
  return resolved.replaceAll("/", "\\").toLowerCase().includes("\\microsoft\\windowsapps\\");
}

/** Keep Windows launcher checks offline, including when the parent enables installs. */
export function pythonProbeEnv(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (platform !== "win32") return env;
  const childEnv = { ...env };
  // Legacy launchers test presence, so even "0" would enable installation.
  for (const key of Object.keys(childEnv)) {
    if (/^(?:PYLAUNCHER_(?:ALLOW|ALWAYS)_INSTALL|PYTHON_MANAGER_AUTOMATIC_INSTALL)$/iu.test(key)) delete childEnv[key];
  }
  childEnv.PYTHON_MANAGER_AUTOMATIC_INSTALL = "0";
  return childEnv;
}

function probeWindowsBatch(invocation: PythonInvocation, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  return new Promise(resolve => {
    if (/["%\r\n]/u.test(invocation.command) || invocation.args.some(arg => /["%\r\n\s&|<>^]/u.test(arg))) {
      resolve(undefined);
      return;
    }
    const comspec = readEnv(env, "ComSpec", "win32") || "cmd.exe";
    const argsPart = invocation.args.length ? ` ${invocation.args.join(" ")}` : "";
    const commandLine = `"${invocation.command}"${argsPart} -I -S -`;
    let settled = false;
    let output = "";
    const finish = (value: string | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(comspec, ["/d", "/s", "/c", `"${commandLine}"`], {
        env,
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
    } catch {
      resolve(undefined);
      return;
    }
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore kill errors */ }
      finish(undefined);
    }, PYTHON_PROBE_TIMEOUT_MS);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      output += chunk;
      if (output.length > PROBE_MAX_BUFFER) {
        try { child.kill(); } catch { /* ignore kill errors */ }
        finish(undefined);
      }
    });
    child.on("error", () => finish(undefined));
    child.on("close", code => finish(code === 0 ? output : undefined));
    child.stdin?.on("error", () => { /* ignore EPIPE if shim exits early */ });
    child.stdin?.end(`${PROBE_SCRIPT}\n`);
  });
}

function createProbe(platform: NodeJS.Platform, parentEnv?: NodeJS.ProcessEnv): PythonProbe {
  const env = pythonProbeEnv(platform, parentEnv);
  return invocation => {
    if (isWindowsBatchCommand(invocation.command, platform)) return probeWindowsBatch(invocation, env);
    const basename = pathApi(platform).basename(invocation.command).toLowerCase();
    const isUv = basename === "uv" || basename === "uv.exe";
    return new Promise(resolve => {
      execFile(
        invocation.command,
        [...invocation.args, "-I", "-S", "-c", PROBE_SCRIPT],
        {
          env,
          encoding: "utf8",
          timeout: isUv ? UV_PROBE_TIMEOUT_MS : PYTHON_PROBE_TIMEOUT_MS,
          windowsHide: true,
          maxBuffer: PROBE_MAX_BUFFER,
        },
        (error, stdout) => resolve(error ? undefined : stdout),
      );
    });
  };
}

function isExecutableFile(filePath: string): boolean {
  try {
    if (!statSync(filePath).isFile()) return false;
    if (process.platform !== "win32") accessSync(filePath, constants.X_OK);
    return true;
  } catch { return false; }
}

function extractProbePayload(text: string): unknown {
  const lines = text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    const markerIndex = line.indexOf(PROBE_MARKER);
    if (markerIndex !== -1) {
      try { return JSON.parse(line.slice(markerIndex + PROBE_MARKER.length)); } catch { return undefined; }
    }
  }
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try { return JSON.parse(trimmed); } catch { /* fall back to last non-empty line */ }
  const last = lines.at(-1);
  if (!last || last === trimmed) return undefined;
  try { return JSON.parse(last); } catch { return undefined; }
}

function installation(invocation: PythonInvocation, text: string): PythonInstallation | undefined {
  const parsed = extractProbePayload(text);
  if (!parsed || typeof parsed !== "object" || !("version" in parsed) || !("executable" in parsed)) return undefined;
  const { version, executable } = parsed;
  if (!Array.isArray(version) || version.length !== 3 || !version.every((part: unknown) => typeof part === "number" && Number.isSafeInteger(part) && part >= 0) || typeof executable !== "string" || !executable) return undefined;
  const [major, minor, patch] = version as [number, number, number];
  return { ...invocation, version: [major, minor, patch], executable };
}

function splitPathEntries(rawPath: string | undefined, platform: NodeJS.Platform): string[] {
  if (!rawPath) return [];
  const delimiter = platform === "win32" ? ";" : ":";
  return rawPath
    .split(delimiter)
    .map(entry => entry.trim().replace(/^"(.*)"$/u, "$1"))
    .filter(Boolean);
}

function windowsExtensions(env: NodeJS.ProcessEnv): string[] {
  const raw = readEnv(env, "PATHEXT", "win32");
  const parsed = (raw ? raw.split(";") : [".COM", ".EXE", ".BAT", ".CMD"])
    .map(ext => ext.trim().toLowerCase())
    .filter(ext => ext.startsWith("."));
  // Keep executable/shim extensions in PATHEXT order while ensuring .exe/.bat/.cmd are checked.
  const ordered: string[] = [];
  for (const ext of [...parsed, ".exe", ".bat", ".cmd"]) {
    if (!ordered.includes(ext)) ordered.push(ext);
  }
  return ordered;
}

function resolveCommandOnPath(
  name: string,
  pathEntries: readonly string[],
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  fileExists: (filePath: string) => boolean,
): string[] {
  const paths = pathApi(platform);
  const matches: string[] = [];
  const extensions = platform === "win32" && !/\.(?:exe|com|cmd|bat)$/iu.test(name) ? windowsExtensions(env) : [""];
  for (const dir of pathEntries) {
    for (const ext of extensions) {
      const candidate = paths.join(dir, `${name}${ext}`);
      if (fileExists(candidate)) {
        matches.push(paths.isAbsolute(candidate) ? candidate : paths.resolve(candidate));
        break;
      }
    }
  }
  return matches;
}

function resolveExplicitPython(
  explicit: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  fileExists?: (filePath: string) => boolean,
): PythonInvocation[] {
  const trimmed = explicit.trim();
  if (!trimmed) return [];
  if (!fileExists) return [{ command: trimmed, args: [] }];
  const paths = pathApi(platform);
  const hasSeparator = trimmed.includes("/") || (platform === "win32" && trimmed.includes("\\"));
  if (hasSeparator || paths.isAbsolute(trimmed)) {
    if (platform === "win32" && !/\.[a-z0-9]+$/iu.test(trimmed)) {
      for (const ext of windowsExtensions(env)) {
        const withExt = `${trimmed}${ext}`;
        if (fileExists(withExt)) return [{ command: withExt, args: [] }];
      }
    }
    return [{ command: trimmed, args: [] }];
  }
  const resolved = resolveCommandOnPath(trimmed, splitPathEntries(readEnv(env, "PATH", platform), platform), platform, env, fileExists);
  return [{ command: resolved[0] ?? trimmed, args: [] }];
}

function commonPythonPaths(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  const paths = pathApi(platform);
  const locations: string[] = [];
  if (platform === "darwin") {
    locations.push(
      "/opt/homebrew/opt/python@3.11/bin/python3.11",
      "/opt/homebrew/opt/python@3.12/bin/python3.12",
      "/opt/homebrew/bin/python3.11",
      "/opt/homebrew/bin/python3.12",
      "/opt/homebrew/bin/python3.13",
      "/opt/homebrew/bin/python3.14",
      "/usr/local/bin/python3.11",
      "/usr/local/bin/python3.12",
      "/usr/local/bin/python3.13",
      "/usr/local/bin/python3.14",
      "/Library/Frameworks/Python.framework/Versions/3.11/bin/python3.11",
      "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12",
      "/Library/Frameworks/Python.framework/Versions/3.13/bin/python3.13",
      "/Library/Frameworks/Python.framework/Versions/3.14/bin/python3.14",
    );
  }
  if (platform !== "win32") {
    const home = readEnv(env, "HOME", platform);
    if (home) {
      locations.push(
        paths.join(home, ".pyenv", "shims", "python"),
        paths.join(home, ".pyenv", "shims", "python3"),
        paths.join(home, ".local", "bin", "python3.11"),
        paths.join(home, ".local", "bin", "python3.12"),
        paths.join(home, ".local", "bin", "python3.13"),
        paths.join(home, ".local", "bin", "python3.14"),
      );
    }
  } else {
    const userProfile = readEnv(env, "USERPROFILE", "win32");
    if (userProfile) {
      locations.push(
        paths.join(userProfile, ".pyenv", "pyenv-win", "shims", "python.bat"),
        paths.join(userProfile, ".pyenv", "pyenv-win", "shims", "python3.bat"),
      );
    }
    const localAppData = readEnv(env, "LOCALAPPDATA", "win32");
    if (localAppData) {
      locations.push(
        paths.join(localAppData, "Programs", "Python", "Python311", "python.exe"),
        paths.join(localAppData, "Programs", "Python", "Python312", "python.exe"),
        paths.join(localAppData, "Programs", "Python", "Python313", "python.exe"),
        paths.join(localAppData, "Programs", "Python", "Python314", "python.exe"),
      );
    }
  }
  return locations;
}

export function buildPythonCandidates(
  platform: NodeJS.Platform = process.platform,
  options: Pick<InspectPythonOptions, "env" | "explicitPython" | "pathExists"> = {},
): PythonInvocation[] {
  const env = options.env ?? process.env;
  const fileExists = options.pathExists;
  const explicit = options.explicitPython?.trim() || readEnv(env, "ZA38_PYTHON", platform)?.trim();
  if (explicit) return resolveExplicitPython(explicit, platform, env, fileExists);

  const candidates: PythonInvocation[] = [];
  const seen = new Set<string>();
  const add = (invocation: PythonInvocation) => {
    const key = `${normalizePathKey(invocation.command, platform)}\0${invocation.args.join("\0")}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(invocation);
  };

  if (!fileExists) {
    for (const command of PYTHON_COMMAND_NAMES) add({ command, args: [] });
    if (platform === "win32") {
      for (const versionArg of PY_LAUNCHER_ARGS) add({ command: "py", args: [versionArg] });
    }
    add({ command: "uv", args: ["run", "--offline", "--no-project", "--no-python-downloads", "--python", ">=3.11", "python"] });
    return candidates;
  }

  const paths = pathApi(platform);
  // An activated environment normally updates PATH. Stale activation variables must not override it.
  const pathEntries = splitPathEntries(readEnv(env, "PATH", platform), platform);
  const pathPythons = resolveCommandOnPath("python", pathEntries, platform, env, fileExists);
  if (pathPythons[0]) add({ command: pathPythons[0], args: [] });

  // Fall back to environment locations if the terminal default cannot be used.
  const virtualEnv = readEnv(env, "VIRTUAL_ENV", platform)?.trim();
  if (virtualEnv) {
    const venvCandidates = platform === "win32"
      ? [paths.join(virtualEnv, "Scripts", "python.exe")]
      : [paths.join(virtualEnv, "bin", "python"), paths.join(virtualEnv, "bin", "python3")];
    for (const venvPython of venvCandidates) {
      if (fileExists(venvPython)) add({ command: venvPython, args: [] });
    }
  }
  const condaPrefix = readEnv(env, "CONDA_PREFIX", platform)?.trim();
  if (condaPrefix) {
    const condaCandidates = platform === "win32"
      ? [paths.join(condaPrefix, "python.exe")]
      : [paths.join(condaPrefix, "bin", "python"), paths.join(condaPrefix, "bin", "python3")];
    for (const condaPython of condaCandidates) {
      if (fileExists(condaPython)) add({ command: condaPython, args: [] });
    }
  }

  for (const name of PYTHON_COMMAND_NAMES) {
    const matches = name === "python" ? pathPythons : resolveCommandOnPath(name, pathEntries, platform, env, fileExists);
    for (const resolved of matches) {
      add({ command: resolved, args: [] });
    }
  }

  // Keep an intentionally empty PATH isolated from global installations.
  if (pathEntries.length > 0) {
    if (platform === "win32") {
      const pyResolved = resolveCommandOnPath("py", pathEntries, "win32", env, fileExists)[0] ?? "py";
      for (const versionArg of PY_LAUNCHER_ARGS) add({ command: pyResolved, args: [versionArg] });
    }
    for (const location of commonPythonPaths(platform, env)) {
      if (fileExists(location)) add({ command: location, args: [] });
    }
    const uvFromPath = resolveCommandOnPath("uv", pathEntries, platform, env, fileExists)[0];
    const uvFallback = platform === "win32"
      ? (() => { const profile = readEnv(env, "USERPROFILE", "win32"); return profile ? paths.join(profile, ".local", "bin", "uv.exe") : undefined; })()
      : (() => { const home = readEnv(env, "HOME", platform); return home ? paths.join(home, ".local", "bin", "uv") : undefined; })();
    const uvResolved = uvFromPath ?? (uvFallback && fileExists(uvFallback) ? uvFallback : undefined);
    if (uvResolved) {
      add({ command: uvResolved, args: ["run", "--offline", "--no-project", "--no-python-downloads", "--python", ">=3.11", "python"] });
    }
  }

  return candidates;
}

/** Pin explicit requests or select the first usable Python, starting with PATH python. */
export async function inspectPythonEnvironment(
  platform: NodeJS.Platform = process.platform,
  run?: PythonProbe,
  options: InspectPythonOptions = {},
): Promise<PythonEnvironment> {
  const useFilesystem = options.pathExists !== undefined || (run === undefined && platform === process.platform);
  const pathExists = options.pathExists ?? (useFilesystem ? isExecutableFile : undefined);
  const runner = run ?? createProbe(platform, options.env);
  const candidates = buildPythonCandidates(platform, {
    ...(options.env ? { env: options.env } : {}),
    ...(options.explicitPython ? { explicitPython: options.explicitPython } : {}),
    ...(pathExists ? { pathExists } : {}),
  });

  let newest: PythonInstallation | undefined;
  for (const candidate of candidates) {
    if (platform === "win32" && isWindowsStoreAlias(candidate.command)) continue;
    const output = await runner(candidate);
    const found = output === undefined ? undefined : installation(candidate, output);
    if (!found) continue;
    if (platform === "win32" && isWindowsStoreAlias(found.executable)) continue;
    const [major, minor] = found.version;
    if (major > 3 || (major === 3 && minor >= MINIMUM_PYTHON_MINOR)) {
      return { status: "ready", installation: found };
    }
    if (!newest || major > newest.version[0] || (major === newest.version[0] && (minor > newest.version[1] || (minor === newest.version[1] && found.version[2] > newest.version[2])))) {
      newest = found;
    }
  }
  return newest ? { status: "outdated", installation: newest } : { status: "missing" };
}

/** Suggestions only. The CLI never installs a system runtime itself. */
export function pythonInstallCommands(platform = process.platform): readonly string[] {
  if (platform === "win32") return ["winget install --exact --id Python.Python.3.12", "py -3.12 --version"];
  if (platform === "darwin") return ["brew install python@3.12", "python3.12 --version"];
  return ["curl -LsSf https://astral.sh/uv/install.sh | sh", '. "$HOME/.local/bin/env"', "uv python install 3.12", "uv run --offline --no-project --python 3.12 python --version"];
}
