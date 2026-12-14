import { execFile } from "node:child_process";

export interface PythonInvocation { command: string; args: readonly string[] }
export interface PythonInstallation extends PythonInvocation { version: readonly [number, number, number]; executable: string }
export type PythonEnvironment = { status: "ready" | "outdated"; installation: PythonInstallation } | { status: "missing" };
export type PythonProbe = (invocation: PythonInvocation) => Promise<string | undefined>;

const probe: PythonProbe = invocation => new Promise(resolve => {
  execFile(invocation.command, [...invocation.args, "-c", 'import json,sys; print(json.dumps({"version":list(sys.version_info[:3]),"executable":sys.executable}))'],
    { encoding: "utf8", timeout: 3000, windowsHide: true, maxBuffer: 8192 },
    (error, stdout) => resolve(error ? undefined : stdout));
});

function installation(invocation: PythonInvocation, text: string): PythonInstallation | undefined {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return undefined; }
  if (!parsed || typeof parsed !== "object" || !("version" in parsed) || !("executable" in parsed)) return undefined;
  const { version, executable } = parsed;
  if (!Array.isArray(version) || version.length !== 3 || !version.every((part: unknown) => typeof part === "number" && Number.isSafeInteger(part) && part >= 0) || typeof executable !== "string" || !executable) return undefined;
  const [major, minor, patch] = version as [number, number, number];
  return { ...invocation, version: [major, minor, patch], executable };
}

/** Check every candidate until a supported interpreter is found; an old PATH
 * default must not hide a separately installed 3.12+ interpreter. No downloads. */
export async function inspectPythonEnvironment(platform = process.platform, run: PythonProbe = probe): Promise<PythonEnvironment> {
  const candidates: PythonInvocation[] = [
    ...(platform === "win32" ? [{ command: "py", args: ["-3.12"] }, { command: "py", args: ["-3"] }] : []),
    ...["python3", "python", "python3.12", "python3.13", "python3.14"].map(command => ({ command, args: [] })),
    { command: "uv", args: ["run", "--offline", "--no-project", "--no-python-downloads", "--python", ">=3.12", "python"] },
  ];
  let newest: PythonInstallation | undefined;
  for (const candidate of candidates) {
    const output = await run(candidate);
    const found = output === undefined ? undefined : installation(candidate, output);
    if (!found) continue;
    const [major, minor] = found.version;
    if (major > 3 || (major === 3 && minor >= 12)) return { status: "ready", installation: found };
    if (!newest || major > newest.version[0] || (major === newest.version[0] && (minor > newest.version[1] || (minor === newest.version[1] && found.version[2] > newest.version[2])))) newest = found;
  }
  return newest ? { status: "outdated", installation: newest } : { status: "missing" };
}

/** Suggestions only. The CLI never installs a system runtime itself. */
export function pythonInstallCommands(platform = process.platform): readonly string[] {
  if (platform === "win32") return ["winget install --exact --id Python.Python.3.12", "py -3.12 --version"];
  if (platform === "darwin") return ["brew install python@3.12", "python3.12 --version"];
  return ["curl -LsSf https://astral.sh/uv/install.sh | sh", '. "$HOME/.local/bin/env"', "uv python install 3.12", "uv run --offline --no-project --python 3.12 python --version"];
}
