import { execFile } from "node:child_process";
import { valid, rcompare } from "semver";
import type { PythonInstallation } from "./python-environment.js";

/** Best-effort, read-only lookup. A missing pip, an offline network, or an
 * unreachable package source all resolve to `undefined` instead of failing the
 * calling command. */
export const BACKEND_LATEST_CHECK_TIMEOUT_MS = 5000;

/** The resolved candidate lives in pip's JSON report; the description can be long. */
const REPORT_MAX_BUFFER = 4 * 1024 * 1024;

/** Parse the `pip install --dry-run --report -` JSON and pick the highest valid
 * version it would install. Anything else is treated as unknown. */
export function parseLatestBackendVersion(report: string): string | undefined {
  const start = report.indexOf("{");
  if (start === -1) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(report.slice(start));
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || !("install" in parsed) || !Array.isArray(parsed.install)) return undefined;
  const versions: string[] = [];
  for (const entry of parsed.install as unknown[]) {
    if (!entry || typeof entry !== "object" || !("metadata" in entry)) continue;
    const metadata = entry.metadata;
    if (!metadata || typeof metadata !== "object" || !("version" in metadata)) continue;
    const version = metadata.version;
    if (typeof version === "string" && valid(version)) versions.push(version);
  }
  return versions.sort(rcompare)[0];
}

export type BackendLatestProbe = (python: PythonInstallation, packageName: string) => Promise<string | undefined>;

/** Resolve the package version pip would install. `pip index versions` is not
 * usable here: it ignores `install.trusted-host`, so a plain-HTTP internal index
 * is rejected. A dry-run install uses the same configuration as the real one. */
export const probeBackendLatestVersion: BackendLatestProbe = (python, packageName) => new Promise(resolve => {
  execFile(python.executable, [
    "-m", "pip", "install", "--dry-run", "--ignore-installed", "--no-deps", "--upgrade", "--quiet",
    "--disable-pip-version-check", "--retries", "0", "--timeout", "3", "--report", "-", packageName,
  ], {
    encoding: "utf8", timeout: BACKEND_LATEST_CHECK_TIMEOUT_MS, windowsHide: true, maxBuffer: REPORT_MAX_BUFFER,
  }, (error, stdout) => {
    resolve(error ? undefined : parseLatestBackendVersion(stdout));
  });
});
