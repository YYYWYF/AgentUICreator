#!/usr/bin/env node
/**
 * Harness Agent kernel fetcher and versioned cache manager for object-storage distribution.
 *
 * The packaged ACP kernel (bundled Python + harness_agent) is tens of megabytes, which the
 * internal npm registry rejects. Instead of publishing it to npm, immutable versioned tarballs
 * and a single pointer `agent-manifest.json` live in a fixed object-storage folder.
 *
 * Default storage layout (per-machine cache):
 *   Windows: %LOCALAPPDATA%\HarnessWorkbench\
 *   POSIX:   ~/.harness-workbench/
 *     ├── current.json                       # Atomic active-version pointer
 *     └── versions/
 *         ├── <version>-<sha256[:8]>/        # Immutable per-build directory (avoids Windows file locks)
 *         └── ...                            # Automatically garbage-collected (default keep = 2)
 *
 * When `--target-dir` or `HARNESS_AGENT_DIR` is explicitly provided, falls back to direct
 * single-directory materialisation for full backward compatibility.
 *
 * Zero external dependencies: runs directly inside npm/pnpm `postinstall` and is also imported
 * at runtime by Creator's non-blocking background updater.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const MANIFEST_FILE = "agent-manifest.json";
const MARKER_FILE = ".installed-sha256";
const LOG_PREFIX = "[fetch-agent]";

export const CURRENT_POINTER_FILE = "current.json";
export const VERSIONS_DIR_NAME = "versions";
export const DEFAULT_VERSION_RANGE = ">=0.2.0-0 <0.3.0";
export const DEFAULT_KEEP_VERSIONS = 2;
export const DEFAULT_MANIFEST_TIMEOUT_MS = 3_000;
export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 120_000;
const LOCK_STALE_MS = 10 * 60 * 1000;
const SEMVER_PATTERN = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;
const NUMERIC_ID = /^(?:0|[1-9]\d*)$/u;
const SAFE_SEGMENT = /^[A-Za-z0-9._+-]+$/u;
const RETRYABLE_FS_CODES = new Set(["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"]);

const HELP = `Harness Agent 内核包拉取与版本管理（对象存储分发）

用法：
  node scripts/fetch-harness-agent.mjs [选项]

选项：
  --manifest <url>         清单地址；默认取 package.json 的 harnessAgent.manifestUrl
                           （可用环境变量 HARNESS_AGENT_MANIFEST_URL 覆盖）
  --version <ver>          精确期望版本（覆盖 versionRange，与清单不符即失败）
  --version-range <range>  SemVer 兼容范围；默认取 harnessAgent.versionRange
  --from-dir <dir>         离线源目录（含 agent-manifest.json 与 tgz，不发网络请求）
  --target-dir <dir>       指定单目录安装落点（绕过多版本缓存；亦可用 HARNESS_AGENT_DIR）
  --keep <n>               自动 GC 保留的最多版本目录数（默认 ${DEFAULT_KEEP_VERSIONS}）
  --timeout <ms>           清单请求超时毫秒数（默认不限）
  --force                  忽略已安装标记，强制重新下载并替换
  --best-effort            只告警不失败（供 postinstall 使用，退出码恒为 0）
  --dry-run                只打印将要执行的动作
  -h, --help               显示本帮助
`;

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // Fallback if SharedArrayBuffer is unavailable in a constrained host.
    const until = Date.now() + ms;
    while (Date.now() < until) { /* spin briefly */ }
  }
}

function isSafeSingleSegment(name) {
  return typeof name === "string"
    && name.length > 0
    && name !== "."
    && name !== ".."
    && !name.includes("..")
    && SAFE_SEGMENT.test(name);
}

function isRetryableFsError(error) {
  const code = error && typeof error === "object" && "code" in error ? error.code : "";
  return typeof code === "string" && RETRYABLE_FS_CODES.has(code);
}

function atomicRenameSync(src, dest, maxRetries = 6) {
  let lastError;
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    try {
      renameSync(src, dest);
      return;
    } catch (error) {
      lastError = error;
      if (!isRetryableFsError(error) || attempt === maxRetries - 1) throw error;
      sleepSync(40 * (attempt + 1));
    }
  }
  throw lastError;
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : "";
    return code === "EPERM";
  }
}

/** Parse a SemVer 2.0.0 string into numeric parts + prerelease identifiers. */
export function parseSemver(raw) {
  if (typeof raw !== "string") return null;
  const match = SEMVER_PATTERN.exec(raw.trim());
  if (!match) return null;
  const prerelease = match[4]
    ? match[4].split(".").map(part => (NUMERIC_ID.test(part) ? Number(part) : part))
    : [];
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

/** Standard SemVer 2.0.0 precedence comparator. */
export function compareSemver(left, right) {
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  if (left.patch !== right.patch) return left.patch - right.patch;
  const leftPre = left.prerelease;
  const rightPre = right.prerelease;
  if (leftPre.length === 0 && rightPre.length === 0) return 0;
  if (leftPre.length === 0) return 1;
  if (rightPre.length === 0) return -1;
  const limit = Math.min(leftPre.length, rightPre.length);
  for (let index = 0; index < limit; index += 1) {
    const a = leftPre[index];
    const b = rightPre[index];
    if (a === b) continue;
    const aNum = typeof a === "number";
    const bNum = typeof b === "number";
    if (aNum && bNum) return a - b;
    if (aNum) return -1;
    if (bNum) return 1;
    return a < b ? -1 : 1;
  }
  return leftPre.length - rightPre.length;
}

function expandRangeToken(token) {
  if (token.startsWith("^")) {
    const target = parseSemver(token.slice(1));
    if (!target) return null;
    const upper = target.major > 0
      ? { major: target.major + 1, minor: 0, patch: 0, prerelease: [] }
      : target.minor > 0
        ? { major: 0, minor: target.minor + 1, patch: 0, prerelease: [] }
        : { major: 0, minor: 0, patch: target.patch + 1, prerelease: [] };
    return [{ op: ">=", target }, { op: "<", target: upper }];
  }
  if (token.startsWith("~")) {
    const target = parseSemver(token.slice(1));
    if (!target) return null;
    return [
      { op: ">=", target },
      { op: "<", target: { major: target.major, minor: target.minor + 1, patch: 0, prerelease: [] } },
    ];
  }
  const match = /^(>=|<=|>|<|=)?(.+)$/u.exec(token);
  if (!match) return null;
  const op = match[1] ?? "=";
  const target = parseSemver(match[2]);
  if (!target) return null;
  return [{ op, target }];
}

function matchesComparatorSet(candidate, setText) {
  const tokens = setText.trim().split(/\s+/u).filter(Boolean);
  if (tokens.length === 0) return false;
  const comparators = [];
  for (const token of tokens) {
    const expanded = expandRangeToken(token);
    if (!expanded) return false;
    comparators.push(...expanded);
  }
  const allowPrerelease = comparators.some(item => item.target.prerelease.length > 0);
  if (candidate.prerelease.length > 0 && !allowPrerelease) return false;
  for (const { op, target } of comparators) {
    // `< X.Y.Z` without a prerelease tag excludes `X.Y.Z-*` prereleases of the next breaking line.
    if (
      op === "<"
      && target.prerelease.length === 0
      && candidate.prerelease.length > 0
      && candidate.major === target.major
      && candidate.minor === target.minor
      && candidate.patch === target.patch
    ) {
      return false;
    }
    const diff = compareSemver(candidate, target);
    if (op === ">=" && diff < 0) return false;
    if (op === "<=" && diff > 0) return false;
    if (op === ">" && diff <= 0) return false;
    if (op === "<" && diff >= 0) return false;
    if (op === "=" && diff !== 0) return false;
  }
  return true;
}

/**
 * Evaluate a SemVer string against a range expression (space-AND, `||`-OR, `>=`, `<=`, `>`, `<`, `=`, `^`, `~`).
 * Prereleases are accepted when an AND-set includes a prerelease bound (e.g. `>=0.2.0-0 <0.3.0`),
 * while `< 0.3.0` rejects `0.3.0-alpha.1` so breaking-line prereleases stay blocked.
 */
export function satisfiesVersionRange(version, range) {
  const trimmedRange = typeof range === "string" ? range.trim() : "";
  if (!trimmedRange) return true;
  const candidate = parseSemver(version);
  if (!candidate) return false;
  return trimmedRange.split("||").some(part => matchesComparatorSet(candidate, part));
}

/** Per-machine HarnessWorkbench root directory holding `current.json` and `versions/`. */
export function agentBaseDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim() || path.win32.join(home, "AppData", "Local");
    return path.win32.join(localAppData, "HarnessWorkbench");
  }
  return path.posix.join(home, ".harness-workbench");
}

/** Legacy single-directory kernel path (and explicit `HARNESS_AGENT_DIR` override). */
export function agentInstallDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  const override = env.HARNESS_AGENT_DIR?.trim();
  if (override) return path.resolve(override);
  const base = agentBaseDir({ platform, env, home });
  return platform === "win32" ? path.win32.join(base, "agent") : path.posix.join(base, "agent");
}

/** Immutable directory name under `versions/`: `<version>-<sha256[:8]>`. */
export function versionDirName(version, sha256) {
  const trimmedVersion = typeof version === "string" ? version.trim() : "";
  const normalizedSha = typeof sha256 === "string" ? sha256.trim().toLowerCase() : "";
  if (!isSafeSingleSegment(trimmedVersion)) {
    throw new Error(`版本目录名不合法，版本号无效：${version}`);
  }
  if (!/^[a-f0-9]{64}$/u.test(normalizedSha)) {
    throw new Error(`版本目录名不合法，SHA-256 无效：${sha256}`);
  }
  return `${trimmedVersion}-${normalizedSha.slice(0, 8)}`;
}

/** Read the distribution config from the published manifest, so consumers share one source of truth. */
export function readAgentConfig(packageRoot = PACKAGE_ROOT) {
  const manifest = JSON.parse(readFileSync(path.join(packageRoot, "package.json"), "utf8"));
  const config = manifest.harnessAgent ?? {};
  return {
    manifestUrl: typeof config.manifestUrl === "string" ? config.manifestUrl.trim() : "",
    version: typeof config.version === "string" ? config.version.trim() : "",
    versionRange: typeof config.versionRange === "string" ? config.versionRange.trim() : "",
  };
}

function parsePositiveInt(raw, label) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${label} 必须是正整数：${raw}`);
  return value;
}

/** Resolve CLI options with precedence: flag > environment > package.json. */
export function parseFetchArgs(argv, { config, env = process.env } = {}) {
  const envKeep = env.HARNESS_AGENT_KEEP_VERSIONS?.trim();
  const options = {
    manifestUrl: env.HARNESS_AGENT_MANIFEST_URL?.trim() || config?.manifestUrl || "",
    expectedVersion: config?.version || "",
    versionRange: config?.versionRange || "",
    fromDir: env.HARNESS_AGENT_FROM_DIR?.trim() ? path.resolve(env.HARNESS_AGENT_FROM_DIR.trim()) : "",
    targetDir: "",
    keep: envKeep ? parsePositiveInt(envKeep, "HARNESS_AGENT_KEEP_VERSIONS") : DEFAULT_KEEP_VERSIONS,
    timeoutMs: 0,
    force: false,
    bestEffort: false,
    dryRun: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = () => {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${token} 缺少取值`);
      index += 1;
      return value;
    };
    if (token === "--manifest") options.manifestUrl = next().trim();
    else if (token.startsWith("--manifest=")) options.manifestUrl = token.slice(11).trim();
    else if (token === "--version") {
      options.expectedVersion = next().trim();
      options.versionRange = "";
    } else if (token.startsWith("--version=")) {
      options.expectedVersion = token.slice(10).trim();
      options.versionRange = "";
    } else if (token === "--version-range") {
      options.versionRange = next().trim();
      options.expectedVersion = "";
    } else if (token.startsWith("--version-range=")) {
      options.versionRange = token.slice(16).trim();
      options.expectedVersion = "";
    } else if (token === "--from-dir") options.fromDir = path.resolve(next());
    else if (token.startsWith("--from-dir=")) options.fromDir = path.resolve(token.slice(11));
    else if (token === "--target-dir") options.targetDir = path.resolve(next());
    else if (token.startsWith("--target-dir=")) options.targetDir = path.resolve(token.slice(13));
    else if (token === "--keep") options.keep = parsePositiveInt(next().trim(), "--keep");
    else if (token.startsWith("--keep=")) options.keep = parsePositiveInt(token.slice(7).trim(), "--keep");
    else if (token === "--timeout") options.timeoutMs = parsePositiveInt(next().trim(), "--timeout");
    else if (token.startsWith("--timeout=")) options.timeoutMs = parsePositiveInt(token.slice(10).trim(), "--timeout");
    else if (token === "--force") options.force = true;
    else if (token === "--best-effort") options.bestEffort = true;
    else if (token === "--dry-run") options.dryRun = true;
    else if (token === "-h" || token === "--help") options.help = true;
    else throw new Error(`未知参数：${token}`);
  }
  return options;
}

function requireString(manifest, field) {
  const value = manifest?.[field];
  if (typeof value !== "string" || !value.trim()) throw new Error(`清单缺少字段 ${field}`);
  return value.trim();
}

/** Reject manifests with traversal file names, invalid checksums, or foreign platforms. */
export function validateManifest(manifest, { platform = process.platform, arch = process.arch } = {}) {
  if (!manifest || typeof manifest !== "object") throw new Error("清单格式无效：不是 JSON 对象");
  const name = requireString(manifest, "name");
  const version = requireString(manifest, "version");
  const file = requireString(manifest, "file");
  const sha256 = requireString(manifest, "sha256").toLowerCase();
  if (!isSafeSingleSegment(file)) throw new Error(`清单字段 file 只允许文件名，不允许路径：${file}`);
  if (!/^[a-f0-9]{64}$/u.test(sha256)) throw new Error(`清单字段 sha256 不是 64 位十六进制：${sha256}`);
  if (typeof manifest.size !== "number" || !Number.isInteger(manifest.size) || manifest.size <= 0) {
    throw new Error("清单字段 size 必须是正整数（tarball 字节数）");
  }
  if (manifest.platform !== platform || manifest.arch !== arch) {
    throw new Error(`清单平台 ${manifest.platform}-${manifest.arch} 与本机 ${platform}-${arch} 不一致`);
  }
  return { name, version, file, sha256, size: manifest.size, builtAt: manifest.builtAt ?? "" };
}

/** Up-to-date means: marker hash matches, manifest version matches and the kernel root is intact. */
export function isInstalled({ targetDir, sha256, version }) {
  const markerPath = path.join(targetDir, MARKER_FILE);
  if (!existsSync(markerPath) || !existsSync(path.join(targetDir, "bundle-manifest.json"))) return false;
  const marker = readFileSync(markerPath, "utf8").trim().split(/\s+/u);
  const installedSha = (marker[0] ?? "").toLowerCase();
  const installedVersion = marker[1] ?? "";
  return installedSha === sha256.toLowerCase() && (!version || installedVersion === version);
}

/** Read and validate `<baseDir>/current.json`; returns null when absent or invalid. */
export function readCurrentPointer(baseDir) {
  const pointerPath = path.join(baseDir, CURRENT_POINTER_FILE);
  if (!existsSync(pointerPath)) return null;
  try {
    const raw = JSON.parse(readFileSync(pointerPath, "utf8"));
    if (!raw || typeof raw !== "object" || raw.schemaVersion !== 1) return null;
    if (typeof raw.version !== "string" || !raw.version.trim()) return null;
    if (typeof raw.sha256 !== "string" || !/^[a-f0-9]{64}$/iu.test(raw.sha256.trim())) return null;
    if (!isSafeSingleSegment(raw.dir)) return null;
    return {
      schemaVersion: 1,
      version: raw.version.trim(),
      sha256: raw.sha256.trim().toLowerCase(),
      dir: raw.dir,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    };
  } catch {
    return null;
  }
}

/** Atomically persist `<baseDir>/current.json` via same-directory temp file + rename. */
export function writeCurrentPointer(baseDir, { version, sha256, dir, updatedAt = new Date().toISOString() }) {
  if (!isSafeSingleSegment(dir)) throw new Error(`current.json 的 dir 非法：${dir}`);
  mkdirSync(baseDir, { recursive: true });
  const payload = {
    schemaVersion: 1,
    version,
    sha256: sha256.toLowerCase(),
    dir,
    updatedAt,
  };
  const pointerPath = path.join(baseDir, CURRENT_POINTER_FILE);
  const tmpPath = path.join(
    baseDir,
    `.${CURRENT_POINTER_FILE}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
  );
  writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  try {
    atomicRenameSync(tmpPath, pointerPath);
  } catch (error) {
    rmSync(tmpPath, { force: true });
    throw error;
  }
  return payload;
}

/** Acquire a per-version lockfile so concurrent Creator startups do not duplicate downloads. */
export function acquireDownloadLock(versionsDir, dirName, { staleMs = LOCK_STALE_MS } = {}) {
  mkdirSync(versionsDir, { recursive: true });
  const lockPath = path.join(versionsDir, `.download-${dirName}.lock`);
  const payload = JSON.stringify({ pid: process.pid, startedAt: Date.now() });

  const tryCreate = () => {
    try {
      writeFileSync(lockPath, payload, { flag: "wx", encoding: "utf8" });
      return true;
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : "";
      if (code === "EEXIST") return false;
      throw error;
    }
  };

  if (!tryCreate()) {
    let stale = false;
    try {
      const parsed = JSON.parse(readFileSync(lockPath, "utf8"));
      const ageMs = Date.now() - Number(parsed?.startedAt ?? 0);
      const pid = Number(parsed?.pid ?? 0);
      if (ageMs > staleMs || !isProcessAlive(pid)) stale = true;
    } catch {
      try {
        const info = statSync(lockPath);
        if (Date.now() - info.mtimeMs > staleMs) stale = true;
      } catch {
        stale = true;
      }
    }
    if (!stale) return { acquired: false, lockPath, release: () => {} };
    rmSync(lockPath, { force: true });
    if (!tryCreate()) return { acquired: false, lockPath, release: () => {} };
  }

  let released = false;
  return {
    acquired: true,
    lockPath,
    release: () => {
      if (released) return;
      released = true;
      rmSync(lockPath, { force: true });
    },
  };
}

function defaultRemoveDir(dirPath) {
  rmSync(dirPath, { recursive: true, force: true });
}

function entryRecencyMs(dirPath) {
  for (const candidate of [path.join(dirPath, MARKER_FILE), path.join(dirPath, "bundle-manifest.json"), dirPath]) {
    try {
      return statSync(candidate).mtimeMs;
    } catch { /* Try next stat candidate. */ }
  }
  return 0;
}

function versionFromDirName(dirName) {
  const stripped = dirName.replace(/-[a-f0-9]{8}$/iu, "");
  return parseSemver(stripped);
}

/**
 * Clean up old kernel version directories and stale staging/lock remnants under `<baseDir>/versions/`.
 * Always preserves `current.json`'s target and `protectDirs` (e.g. the active running process's dir),
 * and silently skips directories locked by another Windows process (`EPERM`/`EBUSY`/`ENOTEMPTY`).
 */
export function pruneOldVersions({
  baseDir,
  keep = DEFAULT_KEEP_VERSIONS,
  protectDirs = [],
  staleMs = LOCK_STALE_MS,
  log = () => {},
  removeDir = defaultRemoveDir,
} = {}) {
  const versionsDir = path.join(baseDir, VERSIONS_DIR_NAME);
  if (!existsSync(versionsDir)) return { removed: [], skippedLocked: [] };

  const current = readCurrentPointer(baseDir);
  const protectedSet = new Set(protectDirs.filter(isSafeSingleSegment));
  if (current?.dir) protectedSet.add(current.dir);

  const removed = [];
  const skippedLocked = [];
  const installedDirs = [];

  let entries;
  try {
    entries = readdirSync(versionsDir, { withFileTypes: true });
  } catch {
    return { removed, skippedLocked };
  }

  for (const entry of entries) {
    const fullPath = path.join(versionsDir, entry.name);
    if (entry.name.startsWith(".staging-")) {
      const match = /^\.staging-(\d+)-(\d+)/u.exec(entry.name);
      const pid = match ? Number(match[1]) : 0;
      const startedAt = match ? Number(match[2]) : 0;
      let isStale = false;
      if (match && ((Date.now() - startedAt > staleMs) || !isProcessAlive(pid))) {
        isStale = true;
      } else {
        try {
          if (Date.now() - statSync(fullPath).mtimeMs > staleMs) isStale = true;
        } catch { /* Ignore vanished entry. */ }
      }
      if (isStale) {
        try {
          removeDir(fullPath);
          removed.push(entry.name);
        } catch (error) {
          if (isRetryableFsError(error)) skippedLocked.push(entry.name);
        }
      }
      continue;
    }
    if (entry.name.startsWith(".download-") && entry.name.endsWith(".lock")) {
      let isStale = false;
      try {
        const parsed = JSON.parse(readFileSync(fullPath, "utf8"));
        const ageMs = Date.now() - Number(parsed?.startedAt ?? 0);
        if (ageMs > staleMs || !isProcessAlive(Number(parsed?.pid ?? 0))) isStale = true;
      } catch {
        try {
          if (Date.now() - statSync(fullPath).mtimeMs > staleMs) isStale = true;
        } catch { /* Ignore vanished entry. */ }
      }
      if (isStale) {
        try { rmSync(fullPath, { force: true }); } catch { /* Best-effort cleanup. */ }
      }
      continue;
    }
    if (entry.name.startsWith(".") || !entry.isDirectory()) continue;
    installedDirs.push({
      name: entry.name,
      fullPath,
      recencyMs: entryRecencyMs(fullPath),
      semver: versionFromDirName(entry.name),
    });
  }

  installedDirs.sort((left, right) => {
    if (right.recencyMs !== left.recencyMs) return right.recencyMs - left.recencyMs;
    if (left.semver && right.semver) {
      const diff = compareSemver(right.semver, left.semver);
      if (diff !== 0) return diff;
    }
    return right.name.localeCompare(left.name);
  });

  const keepLimit = Math.max(1, keep);
  const keepSet = new Set();
  if (current?.dir && installedDirs.some(item => item.name === current.dir)) keepSet.add(current.dir);
  for (const name of protectedSet) {
    if (installedDirs.some(item => item.name === name)) keepSet.add(name);
  }
  for (const item of installedDirs) {
    if (keepSet.size >= keepLimit) break;
    keepSet.add(item.name);
  }

  for (const item of installedDirs) {
    if (keepSet.has(item.name)) continue;
    try {
      removeDir(item.fullPath);
      removed.push(item.name);
    } catch (error) {
      if (isRetryableFsError(error)) {
        skippedLocked.push(item.name);
      } else {
        log(`清理旧版本 ${item.name} 失败（已跳过）：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  return { removed, skippedLocked };
}

function interpreterPath(rootDir, platform) {
  return platform === "win32"
    ? path.join(rootDir, "python", "python.exe")
    : path.join(rootDir, "python", "bin", "python3");
}

/** Fail before swapping directories when the extracted tree cannot start ACP at all. */
function assertBundleRoot(rootDir, { platform, version }) {
  const bundleManifestPath = path.join(rootDir, "bundle-manifest.json");
  if (!existsSync(bundleManifestPath)) throw new Error(`解压结果缺少 bundle-manifest.json：${rootDir}`);
  const bundle = JSON.parse(readFileSync(bundleManifestPath, "utf8"));
  if (bundle.version && bundle.version !== version) {
    throw new Error(`解压出的内核版本 ${bundle.version} 与清单版本 ${version} 不一致`);
  }
  const interpreter = interpreterPath(rootDir, platform);
  if (!existsSync(interpreter)) throw new Error(`解压结果缺少解释器：${interpreter}`);
}

function buildFetchSignal({ timeoutMs = 0, signal } = {}) {
  const timeoutSignal = timeoutMs > 0 && typeof AbortSignal?.timeout === "function"
    ? AbortSignal.timeout(timeoutMs)
    : undefined;
  if (signal && timeoutSignal) {
    return typeof AbortSignal?.any === "function"
      ? AbortSignal.any([signal, timeoutSignal])
      : signal;
  }
  return signal ?? timeoutSignal;
}

async function downloadBytes(url, fetchImpl, signal) {
  const response = signal ? await fetchImpl(url, { signal }) : await fetchImpl(url);
  if (!response.ok) throw new Error(`下载失败 HTTP ${response.status}：${url}`);
  return Buffer.from(await response.arrayBuffer());
}

function checkVersionConstraint(version, { expectedVersion = "", versionRange = "" }) {
  if (expectedVersion && expectedVersion !== version) {
    return {
      ok: false,
      reason: `清单版本 ${version} 与期望版本 ${expectedVersion} 不一致；请确认上传的清单与 Creator 锁定的版本`,
    };
  }
  if (!expectedVersion && versionRange && !satisfiesVersionRange(version, versionRange)) {
    return {
      ok: false,
      reason: `清单版本 ${version} 不在 Creator 兼容范围（${versionRange}）内，请升级 @za38.03/agent-ui-creator`,
    };
  }
  return { ok: true, reason: "" };
}

async function readVerifiedTarball({ pinned, manifestUrl, fromDir, downloadTimeoutMs, signal, log, fetchImpl }) {
  signal?.throwIfAborted?.();
  let bytes;
  if (fromDir) {
    const sourcePath = path.join(fromDir, pinned.file);
    if (!existsSync(sourcePath)) throw new Error(`离线源缺少产物：${sourcePath}`);
    log(`读取离线产物 ${sourcePath}`);
    bytes = readFileSync(sourcePath);
  } else {
    if (!manifestUrl) throw new Error("未配置清单地址：请设置 harnessAgent.manifestUrl 或传入 --manifest");
    const fileUrl = new URL(pinned.file, manifestUrl).toString();
    log(`下载 ${fileUrl}`);
    bytes = await downloadBytes(fileUrl, fetchImpl, buildFetchSignal({ timeoutMs: downloadTimeoutMs, signal }));
  }
  if (bytes.length !== pinned.size) {
    throw new Error(`产物大小不符：期望 ${pinned.size} 字节，实际 ${bytes.length} 字节`);
  }
  const actualSha = createHash("sha256").update(bytes).digest("hex");
  if (actualSha !== pinned.sha256) {
    throw new Error(`产物 SHA-256 不符：期望 ${pinned.sha256}，实际 ${actualSha}`);
  }
  return bytes;
}

function extractTarballToStaging({ bytes, pinned, stagingParentDir, platform, tarCommand }) {
  mkdirSync(stagingParentDir, { recursive: true });
  const stagingDir = path.join(
    stagingParentDir,
    `.staging-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
  );
  mkdirSync(stagingDir, { recursive: true });
  try {
    const extractDir = path.join(stagingDir, "extracted");
    mkdirSync(extractDir, { recursive: true });
    // Run tar inside the extraction directory with a bare filename: both Windows bsdtar and the
    // Git Bash GNU tar misparse absolute "D:\..." arguments as host:path and fail.
    writeFileSync(path.join(extractDir, pinned.file), bytes);
    execFileSync(tarCommand, ["-xzf", pinned.file], { cwd: extractDir, stdio: "pipe" });
    rmSync(path.join(extractDir, pinned.file), { force: true });

    const packagedDir = path.join(extractDir, "package");
    const rootDir = existsSync(packagedDir) ? packagedDir : extractDir;
    assertBundleRoot(rootDir, { platform, version: pinned.version });
    writeFileSync(path.join(rootDir, MARKER_FILE), `${pinned.sha256}  ${pinned.version}\n`, "utf8");
    return { stagingDir, rootDir };
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    throw error;
  }
}

/**
 * Direct single-directory installation into `targetDir` (used for explicit `--target-dir` /
 * `HARNESS_AGENT_DIR` overrides and backward-compatible callers).
 */
export async function fetchAgent({
  manifest,
  manifestUrl = "",
  fromDir = "",
  targetDir,
  expectedVersion = "",
  versionRange = "",
  force = false,
  downloadTimeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS,
  signal,
  platform = process.platform,
  arch = process.arch,
  log = () => {},
  fetchImpl = globalThis.fetch,
  tarCommand = platform === "win32" ? "tar.exe" : "tar",
}) {
  const pinned = validateManifest(manifest, { platform, arch });
  const versionCheck = checkVersionConstraint(pinned.version, { expectedVersion, versionRange });
  if (!versionCheck.ok) throw new Error(versionCheck.reason);
  if (!targetDir) throw new Error("缺少安装目录 targetDir");
  if (!force && isInstalled({ targetDir, sha256: pinned.sha256, version: pinned.version })) {
    log(`内核已是最新 ${pinned.version}（${pinned.sha256.slice(0, 12)}…），跳过下载`);
    return { status: "up-to-date", version: pinned.version, sha256: pinned.sha256, targetDir };
  }

  const bytes = await readVerifiedTarball({
    pinned,
    manifestUrl,
    fromDir,
    downloadTimeoutMs,
    signal,
    log,
    fetchImpl,
  });

  const parentDir = path.dirname(targetDir);
  const { stagingDir, rootDir } = extractTarballToStaging({
    bytes,
    pinned,
    stagingParentDir: parentDir,
    platform,
    tarCommand,
  });
  try {
    if (existsSync(targetDir)) rmSync(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    atomicRenameSync(rootDir, targetDir);
  } finally {
    rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  log(`已安装 ${pinned.name}@${pinned.version} -> ${targetDir}`);
  return { status: "installed", version: pinned.version, sha256: pinned.sha256, targetDir };
}

/**
 * Multi-version cache sync:
 * - Materialises each unique `(version, sha256)` into `<baseDir>/versions/<version>-<sha8>/`;
 * - Atomically flips `<baseDir>/current.json` (never touching any running process's directory);
 * - Supports instant zero-download rollback when the target version is still cached locally;
 * - Guards concurrent installs via lockfile and runs automatic GC (`keep = 2` by default).
 */
export async function syncVersionedAgent({
  manifest,
  manifestUrl = "",
  fromDir = "",
  baseDir,
  expectedVersion = "",
  versionRange = "",
  force = false,
  keep = DEFAULT_KEEP_VERSIONS,
  activeDirName = "",
  downloadTimeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS,
  signal,
  platform = process.platform,
  arch = process.arch,
  log = () => {},
  fetchImpl = globalThis.fetch,
  tarCommand = platform === "win32" ? "tar.exe" : "tar",
  throwOnIncompatible = true,
  removeDir,
}) {
  const pinned = validateManifest(manifest, { platform, arch });
  const versionCheck = checkVersionConstraint(pinned.version, { expectedVersion, versionRange });
  if (!versionCheck.ok) {
    if (throwOnIncompatible) throw new Error(versionCheck.reason);
    return {
      status: "incompatible",
      version: pinned.version,
      sha256: pinned.sha256,
      versionRange: expectedVersion || versionRange,
      reason: versionCheck.reason,
    };
  }
  if (!baseDir) throw new Error("缺少内核缓存根目录 baseDir");

  const dirName = versionDirName(pinned.version, pinned.sha256);
  const versionsDir = path.join(baseDir, VERSIONS_DIR_NAME);
  const targetDir = path.join(versionsDir, dirName);
  const protectDirs = [dirName, ...(activeDirName ? [activeDirName] : [])];
  const current = readCurrentPointer(baseDir);

  const isTargetReady = () => (
    isInstalled({ targetDir, sha256: pinned.sha256, version: pinned.version })
    && existsSync(interpreterPath(targetDir, platform))
  );

  if (!force && current && current.dir === dirName && current.version === pinned.version && current.sha256 === pinned.sha256 && isTargetReady()) {
    pruneOldVersions({ baseDir, keep, protectDirs, log, ...(removeDir ? { removeDir } : {}) });
    log(`内核已是最新 ${pinned.version}（${pinned.sha256.slice(0, 12)}…），跳过下载`);
    return { status: "up-to-date", version: pinned.version, sha256: pinned.sha256, dirName, targetDir };
  }

  if (!force && isTargetReady()) {
    // Refresh marker mtime so GC treats this version as most recently activated.
    writeFileSync(path.join(targetDir, MARKER_FILE), `${pinned.sha256}  ${pinned.version}\n`, "utf8");
    writeCurrentPointer(baseDir, { version: pinned.version, sha256: pinned.sha256, dir: dirName });
    pruneOldVersions({ baseDir, keep, protectDirs, log, ...(removeDir ? { removeDir } : {}) });
    log(`复用本地已缓存内核 ${pinned.version}（${dirName}），已切换 current.json`);
    return {
      status: "switched",
      version: pinned.version,
      sha256: pinned.sha256,
      dirName,
      targetDir,
      previousVersion: current?.version ?? "",
    };
  }

  const lock = acquireDownloadLock(versionsDir, dirName);
  if (!lock.acquired) {
    log(`另一进程正在下载 ${dirName}，跳过本次重复下载`);
    return { status: "busy", version: pinned.version, sha256: pinned.sha256, dirName, targetDir };
  }

  try {
    // Re-check after acquiring lock in case the sibling process just finished.
    if (!force && isTargetReady()) {
      const latestPointer = readCurrentPointer(baseDir);
      if (latestPointer?.dir === dirName && latestPointer.sha256 === pinned.sha256) {
        return { status: "up-to-date", version: pinned.version, sha256: pinned.sha256, dirName, targetDir };
      }
      writeFileSync(path.join(targetDir, MARKER_FILE), `${pinned.sha256}  ${pinned.version}\n`, "utf8");
      writeCurrentPointer(baseDir, { version: pinned.version, sha256: pinned.sha256, dir: dirName });
      pruneOldVersions({ baseDir, keep, protectDirs, log, ...(removeDir ? { removeDir } : {}) });
      return {
        status: "switched",
        version: pinned.version,
        sha256: pinned.sha256,
        dirName,
        targetDir,
        previousVersion: latestPointer?.version ?? "",
      };
    }

    const bytes = await readVerifiedTarball({
      pinned,
      manifestUrl,
      fromDir,
      downloadTimeoutMs,
      signal,
      log,
      fetchImpl,
    });

    const { stagingDir, rootDir } = extractTarballToStaging({
      bytes,
      pinned,
      stagingParentDir: versionsDir,
      platform,
      tarCommand,
    });
    try {
      if (existsSync(targetDir)) {
        rmSync(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
      atomicRenameSync(rootDir, targetDir);
    } finally {
      rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }

    writeCurrentPointer(baseDir, { version: pinned.version, sha256: pinned.sha256, dir: dirName });
    pruneOldVersions({ baseDir, keep, protectDirs, log, ...(removeDir ? { removeDir } : {}) });

    log(`已安装 ${pinned.name}@${pinned.version} -> ${targetDir}`);
    return {
      status: "installed",
      version: pinned.version,
      sha256: pinned.sha256,
      dirName,
      targetDir,
      previousVersion: current?.version ?? "",
    };
  } finally {
    lock.release();
  }
}

/** Load the manifest from object storage, an offline directory, or an explicit URL. */
export async function loadManifest({
  manifestUrl = "",
  fromDir = "",
  timeoutMs = 0,
  signal,
  fetchImpl = globalThis.fetch,
}) {
  if (fromDir) {
    const manifestPath = path.join(fromDir, MANIFEST_FILE);
    if (!existsSync(manifestPath)) throw new Error(`离线源缺少 ${MANIFEST_FILE}：${manifestPath}`);
    return JSON.parse(readFileSync(manifestPath, "utf8"));
  }
  if (!manifestUrl) throw new Error(`未配置清单地址：请设置 harnessAgent.manifestUrl 或传入 --manifest`);
  const fetchSignal = buildFetchSignal({ timeoutMs, signal });
  const response = fetchSignal ? await fetchImpl(manifestUrl, { signal: fetchSignal }) : await fetchImpl(manifestUrl);
  if (!response.ok) throw new Error(`清单下载失败 HTTP ${response.status}：${manifestUrl}`);
  return JSON.parse(await response.text());
}

async function main(argv) {
  const config = readAgentConfig();
  const options = parseFetchArgs(argv, { config });
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const explicitTargetDir = options.targetDir || (process.env.HARNESS_AGENT_DIR?.trim() ? path.resolve(process.env.HARNESS_AGENT_DIR.trim()) : "");
  const baseDir = agentBaseDir();
  const log = message => console.log(`${LOG_PREFIX} ${message}`);

  if (!options.manifestUrl && !options.fromDir) {
    const hint = `${LOG_PREFIX} 未配置 harnessAgent.manifestUrl（packages/creator/package.json）；`
      + `请填入对象存储上的 ${MANIFEST_FILE} 地址后重试，或改用 --from-dir 指定离线目录。`;
    if (options.bestEffort) {
      console.log(hint);
      return 0;
    }
    throw new Error(hint.replace(`${LOG_PREFIX} `, ""));
  }

  const manifest = await loadManifest({
    manifestUrl: options.manifestUrl,
    fromDir: options.fromDir,
    timeoutMs: options.timeoutMs,
  });
  if (options.dryRun) {
    const pinned = validateManifest(manifest, { platform: process.platform, arch: process.arch });
    const destination = explicitTargetDir || path.join(baseDir, VERSIONS_DIR_NAME, versionDirName(pinned.version, pinned.sha256));
    log(`dry-run：将安装 ${pinned.name}@${pinned.version}（${pinned.size} 字节）-> ${destination}`);
    return 0;
  }

  if (explicitTargetDir) {
    const result = await fetchAgent({
      manifest,
      manifestUrl: options.manifestUrl,
      fromDir: options.fromDir,
      targetDir: explicitTargetDir,
      expectedVersion: options.expectedVersion,
      versionRange: options.versionRange,
      force: options.force,
      log,
    });
    log(result.status === "installed" ? "完成；重启 Creator 后生效" : "无需更新");
    return 0;
  }

  const result = await syncVersionedAgent({
    manifest,
    manifestUrl: options.manifestUrl,
    fromDir: options.fromDir,
    baseDir,
    expectedVersion: options.expectedVersion,
    versionRange: options.versionRange,
    force: options.force,
    keep: options.keep,
    log,
  });
  if (result.status === "installed" || result.status === "switched") {
    log("完成；下次启动 Creator 自动生效");
  } else if (result.status === "busy") {
    log("另一进程正在下载同一版本，请稍候重试");
  } else {
    log("无需更新");
  }
  return 0;
}

const invokedDirectly = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(entry);
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  const bestEffort = process.argv.includes("--best-effort");
  main(process.argv.slice(2))
    .then(code => process.exit(code))
    .catch(error => {
      const message = error instanceof Error ? error.message : String(error);
      if (bestEffort) {
        console.warn(`${LOG_PREFIX} 跳过：${message}`);
        process.exit(0);
      }
      console.error(`${LOG_PREFIX} 失败：${message}`);
      process.exit(1);
    });
}
