import path from "node:path";
import { pathToFileURL } from "node:url";
import { creatorDistributionRoot } from "../../creatorRuntimeDistribution.js";
import { CREATOR_ACP_EXECUTABLE_ENV } from "../../shared.js";
import { isRecord } from "../runtimeContract.js";
import {
  extractManagedVersionDirName,
  readCreatorHarnessAgentConfig,
  type AcpCommandResolution,
  type CreatorHarnessAgentConfig,
} from "./discovery.js";

const DEFAULT_BACKGROUND_MANIFEST_TIMEOUT_MS = 3_000;
const DEFAULT_INITIAL_MANIFEST_TIMEOUT_MS = 10_000;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 120_000;
const DEFAULT_KEEP_VERSIONS = 2;

export interface FetcherSyncResult {
  readonly status: "installed" | "switched" | "up-to-date" | "incompatible" | "busy";
  readonly version: string;
  readonly sha256?: string;
  readonly dirName?: string;
  readonly targetDir?: string;
  readonly versionRange?: string;
  readonly reason?: string;
}

export interface KernelFetcherModule {
  agentBaseDir(options?: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; home?: string }): string;
  loadManifest(options: {
    manifestUrl?: string;
    fromDir?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
    fetchImpl?: typeof globalThis.fetch;
  }): Promise<unknown>;
  syncVersionedAgent(options: {
    manifest: unknown;
    manifestUrl?: string;
    fromDir?: string;
    baseDir: string;
    expectedVersion?: string;
    versionRange?: string;
    force?: boolean;
    keep?: number;
    activeDirName?: string;
    downloadTimeoutMs?: number;
    signal?: AbortSignal;
    platform?: NodeJS.Platform;
    arch?: string;
    log?: (message: string) => void;
    fetchImpl?: typeof globalThis.fetch;
    throwOnIncompatible?: boolean;
  }): Promise<FetcherSyncResult>;
  pruneOldVersions(options: {
    baseDir: string;
    keep?: number;
    protectDirs?: readonly string[];
    log?: (message: string) => void;
  }): { removed: string[]; skippedLocked: string[] };
}

export interface KernelSyncOutcome {
  readonly status: "installed" | "switched" | "up-to-date" | "incompatible" | "busy" | "error" | "skipped";
  readonly version?: string;
  readonly message?: string;
}

export interface KernelSyncHandle {
  /** Defined only when no local kernel existed at startup and an initial fetch is in flight. */
  readonly initialReady: Promise<KernelSyncOutcome> | undefined;
  /** Settles once any startup/background check completes (never rejects). */
  readonly backgroundDone: Promise<KernelSyncOutcome>;
  dispose(): void;
}

export interface StartKernelSyncOptions {
  readonly environment: NodeJS.ProcessEnv;
  readonly mode: string;
  readonly initialResolution: AcpCommandResolution;
  readonly config?: CreatorHarnessAgentConfig;
  readonly baseDir?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly backgroundManifestTimeoutMs?: number;
  readonly initialManifestTimeoutMs?: number;
  readonly downloadTimeoutMs?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly loadFetcher?: () => Promise<KernelFetcherModule>;
  readonly log?: (message: string) => void;
}

function readEnvCaseInsensitive(env: NodeJS.ProcessEnv, name: string, windows: boolean): string | undefined {
  const raw = windows
    ? Object.entries(env).find(([key]) => key.toUpperCase() === name.toUpperCase())?.[1]
    : env[name];
  const trimmed = raw?.trim();
  return trimmed || undefined;
}

function isAutoUpdateDisabled(env: NodeJS.ProcessEnv, windows: boolean): boolean {
  const value = readEnvCaseInsensitive(env, "HARNESS_AUTO_UPDATE", windows);
  return Boolean(value && /^(?:0|false|no|off)$/iu.test(value));
}

function resolveKeepCount(env: NodeJS.ProcessEnv, windows: boolean): number {
  const raw = readEnvCaseInsensitive(env, "HARNESS_AGENT_KEEP_VERSIONS", windows);
  if (!raw) return DEFAULT_KEEP_VERSIONS;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_KEEP_VERSIONS;
}

function asKernelFetcherModule(mod: unknown): KernelFetcherModule {
  if (
    !isRecord(mod)
    || typeof mod.agentBaseDir !== "function"
    || typeof mod.loadManifest !== "function"
    || typeof mod.syncVersionedAgent !== "function"
    || typeof mod.pruneOldVersions !== "function"
  ) {
    throw new Error("CREATOR_KERNEL_FETCHER_INVALID");
  }
  return mod as unknown as KernelFetcherModule;
}

async function defaultLoadFetcher(): Promise<KernelFetcherModule> {
  const scriptPath = path.join(creatorDistributionRoot(), "scripts", "fetch-harness-agent.mjs");
  const loaded: unknown = await import(pathToFileURL(scriptPath).href);
  return asKernelFetcherModule(loaded);
}

/**
 * Orchestrate Option B kernel updates on Creator startup:
 * - When a managed local kernel already exists: never block startup; check `agent-manifest.json`
 *   in the background (3s timeout, silent on offline/errors), pre-download compatible updates into
 *   a new `versions/<ver>-<sha8>/` directory, atomically flip `current.json`, run GC (`keep = 2`),
 *   and emit a single lightweight notice for the next restart.
 * - When no local kernel exists yet: kick off an immediate background download whose promise
 *   (`initialReady`) is awaited seamlessly by `CreatorAcpRuntime.#connect()` on the first turn.
 */
export function startKernelSync(options: StartKernelSyncOptions): KernelSyncHandle {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const windows = platform === "win32";
  const env = options.environment;
  const log = options.log ?? (message => { process.stderr.write(`${message}\n`); });
  const inert = (): KernelSyncHandle => ({
    initialReady: undefined,
    backgroundDone: Promise.resolve({ status: "skipped" }),
    dispose() {},
  });

  if (options.mode === "echo") return inert();
  if (readEnvCaseInsensitive(env, CREATOR_ACP_EXECUTABLE_ENV, windows)) return inert();
  if (readEnvCaseInsensitive(env, "HARNESS_AGENT_DIR", windows)) return inert();
  if (readEnvCaseInsensitive(env, "HARNESS_BUNDLED_AGENT_DIR", windows)) return inert();
  if (isAutoUpdateDisabled(env, windows)) return inert();

  const config = options.config ?? readCreatorHarnessAgentConfig();
  const manifestUrl = readEnvCaseInsensitive(env, "HARNESS_AGENT_MANIFEST_URL", windows) ?? config.manifestUrl;
  const fromDir = readEnvCaseInsensitive(env, "HARNESS_AGENT_FROM_DIR", windows) ?? "";
  if (!manifestUrl && !fromDir) return inert();

  const hasLocal = options.initialResolution.available;
  if (hasLocal && options.initialResolution.source !== "bundled") return inert();
  if (!hasLocal && options.initialResolution.code !== "CREATOR_ACP_AGENT_NOT_FOUND") return inert();

  const keep = resolveKeepCount(env, windows);
  const controller = new AbortController();
  const loadFetcher = options.loadFetcher ?? defaultLoadFetcher;
  const downloadTimeoutMs = options.downloadTimeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;
  const expectedVersion = config.versionRange ? "" : config.version;
  const versionRange = config.versionRange;
  const activeExecutable = hasLocal ? options.initialResolution.command.executable : undefined;

  const runSync = async (isInitial: boolean): Promise<KernelSyncOutcome> => {
    try {
      const fetcher = await loadFetcher();
      if (controller.signal.aborted) return { status: "skipped" };
      const baseDir = options.baseDir ?? fetcher.agentBaseDir({ platform, env });
      const activeDirName = activeExecutable
        ? extractManagedVersionDirName(activeExecutable, baseDir, platform)
        : undefined;
      const manifestTimeoutMs = isInitial
        ? (options.initialManifestTimeoutMs ?? DEFAULT_INITIAL_MANIFEST_TIMEOUT_MS)
        : (options.backgroundManifestTimeoutMs ?? DEFAULT_BACKGROUND_MANIFEST_TIMEOUT_MS);

      let manifest: unknown;
      try {
        manifest = await fetcher.loadManifest({
          manifestUrl,
          fromDir,
          timeoutMs: manifestTimeoutMs,
          signal: controller.signal,
          ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        });
      } catch (error) {
        if (!isInitial && !controller.signal.aborted) {
          // Offline or slow network during background check: stay silent and still run local GC.
          try {
            fetcher.pruneOldVersions({
              baseDir,
              keep,
              protectDirs: activeDirName ? [activeDirName] : [],
            });
          } catch { /* Best-effort GC. */ }
        }
        throw error;
      }

      if (controller.signal.aborted) return { status: "skipped" };
      const result = await fetcher.syncVersionedAgent({
        manifest,
        manifestUrl,
        fromDir,
        baseDir,
        expectedVersion,
        versionRange,
        keep,
        ...(activeDirName ? { activeDirName } : {}),
        downloadTimeoutMs,
        signal: controller.signal,
        platform,
        arch,
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        throwOnIncompatible: false,
      });

      if (controller.signal.aborted) return { status: "skipped" };
      if (result.status === "installed" || result.status === "switched") {
        log(
          isInitial
            ? `[Creator] Harness 内核 ${result.version} 已就绪。`
            : `[Creator] 已后台就绪 Harness 内核 ${result.version}，下次重启 Creator 自动生效。`,
        );
      } else if (result.status === "incompatible") {
        const rangeLabel = versionRange || expectedVersion;
        log(
          isInitial
            ? `[Creator] 远端 Harness 内核 ${result.version} 与当前兼容范围（${rangeLabel}）不匹配，请升级 @za38.03/agent-ui-creator。`
            : `[Creator] 发现不兼容的新版本 Harness 内核 ${result.version}（当前兼容 ${rangeLabel}），请升级 @za38.03/agent-ui-creator。`,
        );
      } else if (isInitial && result.status === "up-to-date") {
        log(`[Creator] Harness 内核 ${result.version} 已就绪。`);
      } else if (isInitial && result.status === "busy") {
        log(`[Creator] 另一进程正在下载 Harness 内核 ${result.version}，请稍候重试。`);
      }

      return {
        status: result.status,
        version: result.version,
        ...(result.reason ? { message: result.reason } : {}),
      };
    } catch (error) {
      if (controller.signal.aborted) return { status: "skipped" };
      const message = error instanceof Error ? error.message : String(error);
      if (isInitial) {
        log(`[Creator] 下载 Harness 内核失败（${message}）；可手动运行 pnpm fetch:agent 或配置 HARNESS_AGENT_DIR。`);
      }
      return { status: "error", message };
    }
  };

  if (!hasLocal) {
    log("[Creator] 本地未找到 Harness 内核，正在后台下载...");
    const initialReady = runSync(true);
    return {
      initialReady,
      backgroundDone: initialReady,
      dispose: () => controller.abort(),
    };
  }

  const backgroundDone = runSync(false);
  return {
    initialReady: undefined,
    backgroundDone,
    dispose: () => controller.abort(),
  };
}
