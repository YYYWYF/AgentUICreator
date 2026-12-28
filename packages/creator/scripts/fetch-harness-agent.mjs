#!/usr/bin/env node
/**
 * Harness Agent kernel fetcher for object-storage distribution.
 *
 * The packaged ACP kernel (bundled Python + harness_agent) is tens of megabytes, which the
 * internal npm registry rejects. Instead of publishing it to npm, the tarball and its
 * `agent-manifest.json` live in object storage; this script downloads, verifies and extracts
 * them into the per-machine directory that `resolveAcpCommand` already probes as `bundled`
 * (`%LOCALAPPDATA%\HarnessWorkbench\agent` on Windows, `~/.harness-workbench/agent` elsewhere).
 *
 * Ownership boundary: this script only materialises the kernel directory. It never edits the
 * kernel contents, never touches `node_modules`, and never decides which build Creator should
 * run — the manifest version plus `harnessAgent.version` in package.json are the only inputs.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const MANIFEST_FILE = "agent-manifest.json";
const MARKER_FILE = ".installed-sha256";
const LOG_PREFIX = "[fetch-agent]";
const HELP = `Harness Agent 内核包拉取（对象存储分发）

用法：
  node scripts/fetch-harness-agent.mjs [选项]

选项：
  --manifest <url>    清单地址；默认取 package.json 的 harnessAgent.manifestUrl
                      （可用环境变量 HARNESS_AGENT_MANIFEST_URL 覆盖）
  --version <ver>     期望版本；默认取 harnessAgent.version，与清单不符即失败
  --from-dir <dir>    离线源目录（含 agent-manifest.json 与 tgz，不发网络请求）
  --target-dir <dir>  安装目录；默认 %LOCALAPPDATA%\\HarnessWorkbench\\agent
                      （可用环境变量 HARNESS_AGENT_DIR 覆盖）
  --force             忽略已安装标记，强制重新下载并替换
  --best-effort       只告警不失败（供 postinstall 使用，退出码恒为 0）
  --dry-run           只打印将要执行的动作
  -h, --help          显示本帮助
`;

/** Per-machine kernel directory, kept in sync with `agentInstallDirCandidates` in the ACP discovery. */
export function agentInstallDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  const override = env.HARNESS_AGENT_DIR?.trim();
  if (override) return path.resolve(override);
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim() || path.win32.join(home, "AppData", "Local");
    return path.win32.join(localAppData, "HarnessWorkbench", "agent");
  }
  return path.posix.join(home, ".harness-workbench", "agent");
}

/** Read the distribution config from the published manifest, so consumers share one source of truth. */
export function readAgentConfig(packageRoot = PACKAGE_ROOT) {
  const manifest = JSON.parse(readFileSync(path.join(packageRoot, "package.json"), "utf8"));
  const config = manifest.harnessAgent ?? {};
  return {
    manifestUrl: typeof config.manifestUrl === "string" ? config.manifestUrl.trim() : "",
    version: typeof config.version === "string" ? config.version.trim() : "",
  };
}

/** Resolve CLI options with precedence: flag > environment > package.json. */
export function parseFetchArgs(argv, { config, env = process.env } = {}) {
  const options = {
    manifestUrl: env.HARNESS_AGENT_MANIFEST_URL?.trim() || config?.manifestUrl || "",
    expectedVersion: config?.version || "",
    fromDir: env.HARNESS_AGENT_FROM_DIR?.trim() ? path.resolve(env.HARNESS_AGENT_FROM_DIR.trim()) : "",
    targetDir: "",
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
    else if (token === "--version") options.expectedVersion = next().trim();
    else if (token.startsWith("--version=")) options.expectedVersion = token.slice(10).trim();
    else if (token === "--from-dir") options.fromDir = path.resolve(next());
    else if (token.startsWith("--from-dir=")) options.fromDir = path.resolve(token.slice(11));
    else if (token === "--target-dir") options.targetDir = path.resolve(next());
    else if (token.startsWith("--target-dir=")) options.targetDir = path.resolve(token.slice(13));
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

/** Reject manifests that would install a different kernel than the one Creator was pinned to. */
export function validateManifest(manifest, { platform = process.platform, arch = process.arch } = {}) {
  if (!manifest || typeof manifest !== "object") throw new Error("清单格式无效：不是 JSON 对象");
  const name = requireString(manifest, "name");
  const version = requireString(manifest, "version");
  const file = requireString(manifest, "file");
  const sha256 = requireString(manifest, "sha256").toLowerCase();
  if (!/^[a-z0-9._-]+$/u.test(file)) throw new Error(`清单字段 file 只允许文件名，不允许路径：${file}`);
  if (!/^[a-f0-9]{64}$/u.test(sha256)) throw new Error(`清单字段 sha256 不是 64 位十六进制：${sha256}`);
  if (typeof manifest.size !== "number" || !Number.isInteger(manifest.size) || manifest.size <= 0) {
    throw new Error("清单字段 size 必须是正整数（tarball 字节数）");
  }
  if (manifest.platform !== platform || manifest.arch !== arch) {
    throw new Error(`清单平台 ${manifest.platform}-${manifest.arch} 与本机 ${platform}-${arch} 不一致`);
  }
  return { name, version, file, sha256, size: manifest.size, builtAt: manifest.builtAt ?? "" };
}

function fileSha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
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

async function downloadBytes(url, fetchImpl) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`下载失败 HTTP ${response.status}：${url}`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Download (or read) the pinned tarball, verify it, extract it next to the target and swap it in.
 * The swap is directory-level so a failed run always leaves the previous kernel usable.
 */
export async function fetchAgent({
  manifest,
  manifestUrl = "",
  fromDir = "",
  targetDir,
  expectedVersion = "",
  force = false,
  platform = process.platform,
  arch = process.arch,
  log = () => {},
  fetchImpl = globalThis.fetch,
  tarCommand = platform === "win32" ? "tar.exe" : "tar",
}) {
  const pinned = validateManifest(manifest, { platform, arch });
  if (expectedVersion && expectedVersion !== pinned.version) {
    throw new Error(`清单版本 ${pinned.version} 与期望版本 ${expectedVersion} 不一致；请确认上传的清单与 Creator 锁定的版本`);
  }
  if (!targetDir) throw new Error("缺少安装目录 targetDir");
  if (!force && isInstalled({ targetDir, sha256: pinned.sha256, version: pinned.version })) {
    log(`内核已是最新 ${pinned.version}（${pinned.sha256.slice(0, 12)}…），跳过下载`);
    return { status: "up-to-date", version: pinned.version, targetDir };
  }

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
    bytes = await downloadBytes(fileUrl, fetchImpl);
  }

  if (bytes.length !== pinned.size) {
    throw new Error(`产物大小不符：期望 ${pinned.size} 字节，实际 ${bytes.length} 字节`);
  }
  const actualSha = createHash("sha256").update(bytes).digest("hex");
  if (actualSha !== pinned.sha256) {
    throw new Error(`产物 SHA-256 不符：期望 ${pinned.sha256}，实际 ${actualSha}`);
  }

  const parentDir = path.dirname(targetDir);
  mkdirSync(parentDir, { recursive: true });
  const stagingDir = path.join(parentDir, `.agent-staging-${process.pid}-${Date.now()}`);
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

    if (existsSync(targetDir)) rmSync(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    renameSync(rootDir, targetDir);
    writeFileSync(path.join(targetDir, MARKER_FILE), `${pinned.sha256}  ${pinned.version}\n`, "utf8");
  } finally {
    rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  log(`已安装 ${pinned.name}@${pinned.version} -> ${targetDir}`);
  return { status: "installed", version: pinned.version, targetDir };
}

/** Load the manifest from object storage, an offline directory, or an explicit URL. */
export async function loadManifest({ manifestUrl = "", fromDir = "", fetchImpl = globalThis.fetch }) {
  if (fromDir) {
    const manifestPath = path.join(fromDir, MANIFEST_FILE);
    if (!existsSync(manifestPath)) throw new Error(`离线源缺少 ${MANIFEST_FILE}：${manifestPath}`);
    return JSON.parse(readFileSync(manifestPath, "utf8"));
  }
  if (!manifestUrl) throw new Error(`未配置清单地址：请设置 harnessAgent.manifestUrl 或传入 --manifest`);
  const response = await fetchImpl(manifestUrl);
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
  const targetDir = options.targetDir || agentInstallDir();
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

  const manifest = await loadManifest({ manifestUrl: options.manifestUrl, fromDir: options.fromDir });
  if (options.dryRun) {
    const pinned = validateManifest(manifest, { platform: process.platform, arch: process.arch });
    log(`dry-run：将安装 ${pinned.name}@${pinned.version}（${pinned.size} 字节）-> ${targetDir}`);
    return 0;
  }
  const result = await fetchAgent({
    manifest,
    manifestUrl: options.manifestUrl,
    fromDir: options.fromDir,
    targetDir,
    expectedVersion: options.expectedVersion,
    force: options.force,
    log,
  });
  log(result.status === "installed" ? "完成；重启 Creator 后生效" : "无需更新");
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
