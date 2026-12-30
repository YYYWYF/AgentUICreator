import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { resolveAcpCommand } from "../src/agent/acp/discovery.js";
import { startKernelSync } from "../src/agent/acp/kernelUpdater.js";

interface BundleFixture {
  readonly version: string;
  readonly file: string;
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly manifest: {
    readonly schemaVersion: 1;
    readonly name: string;
    readonly version: string;
    readonly platform: NodeJS.Platform;
    readonly arch: string;
    readonly file: string;
    readonly sha256: string;
    readonly size: number;
    readonly builtAt: string;
  };
}

const roots: string[] = [];
const servers: http.Server[] = [];
const tarCommand = process.platform === "win32" ? "tar.exe" : "tar";

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function buildBundleFixture(version: string, marker: string): BundleFixture {
  const dir = makeTempDir("creator-kernel-fixture-");
  const pkgDir = path.join(dir, "package");
  const interpreter = process.platform === "win32"
    ? path.join(pkgDir, "python", "python.exe")
    : path.join(pkgDir, "python", "bin", "python3");
  fs.mkdirSync(path.dirname(interpreter), { recursive: true });
  fs.writeFileSync(interpreter, marker);
  if (process.platform !== "win32") fs.chmodSync(interpreter, 0o755);
  fs.writeFileSync(
    path.join(pkgDir, "bundle-manifest.json"),
    JSON.stringify({ name: "harness-agent", version, platform: process.platform, arch: process.arch }, null, 2),
  );
  const file = `harness-agent-${version}-${process.platform}-${process.arch}.tgz`;
  execFileSync(tarCommand, ["-czf", file, "package"], { cwd: dir });
  const bytes = fs.readFileSync(path.join(dir, file));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    version,
    file,
    bytes,
    sha256,
    manifest: {
      schemaVersion: 1,
      name: `@za38.03/harness-agent-${process.platform}-${process.arch}`,
      version,
      platform: process.platform,
      arch: process.arch,
      file,
      sha256,
      size: bytes.length,
      builtAt: "2026-12-30T00:00:00.000Z",
    },
  };
}

async function startFixtureServer(initial: BundleFixture) {
  let current = initial;
  const tarballs = new Map<string, Buffer>([[initial.file, initial.bytes]]);
  const hits = { manifest: 0, tarball: 0 };
  const server = http.createServer((req, res) => {
    if (req.url === "/agent-manifest.json") {
      hits.manifest += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(current.manifest));
      return;
    }
    const name = (req.url ?? "").replace(/^\//u, "");
    const payload = tarballs.get(name);
    if (payload) {
      hits.tarball += 1;
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(payload);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind fixture server");
  return {
    manifestUrl: `http://127.0.0.1:${address.port}/agent-manifest.json`,
    hits,
    publish(next: BundleFixture) {
      current = next;
      tarballs.set(next.file, next.bytes);
    },
  };
}

test("downloads missing kernel on startup and pre-downloads updates silently in the background", async () => {
  const v020 = buildBundleFixture("0.2.0", "#!/bin/sh\necho v020\n");
  const v021 = buildBundleFixture("0.2.1", "#!/bin/sh\necho v021\n");
  const v030 = buildBundleFixture("0.3.0", "#!/bin/sh\necho v030\n");
  const server = await startFixtureServer(v020);

  const fakeHome = makeTempDir("creator-home-");
  const baseDir = process.platform === "win32"
    ? path.win32.join(fakeHome, "AppData", "Local", "HarnessWorkbench")
    : path.posix.join(fakeHome, ".harness-workbench");
  const env: NodeJS.ProcessEnv = {
    ...(process.platform === "win32" ? { LOCALAPPDATA: path.win32.join(fakeHome, "AppData", "Local") } : {}),
    HARNESS_AGENT_MANIFEST_URL: server.manifestUrl,
  };
  const config = { manifestUrl: "", version: "", versionRange: ">=0.2.0-0 <0.3.0" };

  // 1. Fresh machine: no local kernel -> starts initialReady immediately and installs 0.2.0.
  const missingProbe = resolveAcpCommand({}, {
    environment: env,
    home: fakeHome,
    versionRange: config.versionRange,
    resolvePackageDir: () => undefined,
  });
  expect(missingProbe.available).toBe(false);

  const initialLogs: string[] = [];
  const firstSync = startKernelSync({
    environment: env,
    mode: "domain-write",
    initialResolution: missingProbe,
    config,
    baseDir,
    log: message => initialLogs.push(message),
  });
  expect(firstSync.initialReady).toBeDefined();
  const initialOutcome = await firstSync.initialReady;
  expect(initialOutcome).toMatchObject({ status: "installed", version: "0.2.0" });
  expect(initialLogs.some(line => line.includes("本地未找到 Harness 内核"))).toBe(true);
  expect(initialLogs.some(line => line.includes("Harness 内核 0.2.0 已就绪"))).toBe(true);

  const resolved020 = resolveAcpCommand({}, {
    environment: env,
    home: fakeHome,
    versionRange: config.versionRange,
    resolvePackageDir: () => undefined,
  });
  expect(resolved020).toMatchObject({ available: true, source: "bundled", kernelVersion: "0.2.0" });

  // 2. Local kernel exists and server publishes 0.2.1 -> non-blocking background pre-download + lightweight notice.
  server.publish(v021);
  const bgLogs: string[] = [];
  const bgSync = startKernelSync({
    environment: env,
    mode: "domain-write",
    initialResolution: resolved020,
    config,
    baseDir,
    log: message => bgLogs.push(message),
  });
  expect(bgSync.initialReady).toBeUndefined();
  const bgOutcome = await bgSync.backgroundDone;
  expect(bgOutcome).toMatchObject({ status: "installed", version: "0.2.1" });
  expect(bgLogs).toEqual(["[Creator] 已后台就绪 Harness 内核 0.2.1，下次重启 Creator 自动生效。"]);

  // Next restart immediately resolves 0.2.1 via updated current.json while 0.2.0 stays cached.
  const resolved021 = resolveAcpCommand({}, {
    environment: env,
    home: fakeHome,
    versionRange: config.versionRange,
    resolvePackageDir: () => undefined,
  });
  expect(resolved021).toMatchObject({ available: true, source: "bundled", kernelVersion: "0.2.1" });

  // 3. Server publishes breaking 0.3.0 -> keeps 0.2.1 intact and logs upgrade hint.
  server.publish(v030);
  const breakingLogs: string[] = [];
  const breakingSync = startKernelSync({
    environment: env,
    mode: "domain-write",
    initialResolution: resolved021,
    config,
    baseDir,
    log: message => breakingLogs.push(message),
  });
  const breakingOutcome = await breakingSync.backgroundDone;
  expect(breakingOutcome).toMatchObject({ status: "incompatible", version: "0.3.0" });
  expect(breakingLogs[0]).toContain("发现不兼容的新版本 Harness 内核 0.3.0");
  const still021 = resolveAcpCommand({}, {
    environment: env,
    home: fakeHome,
    versionRange: config.versionRange,
    resolvePackageDir: () => undefined,
  });
  expect(still021).toMatchObject({ available: true, kernelVersion: "0.2.1" });
});

test("stays silent on offline background timeouts and honors HARNESS_AUTO_UPDATE=0 and explicit overrides", async () => {
  const baseDir = makeTempDir("creator-offline-");
  const activeResolution = {
    available: true as const,
    source: "bundled" as const,
    kernelVersion: "0.2.0",
    command: {
      executable: path.join(baseDir, "versions", "0.2.0-11111111", "python", "bin", "python3"),
      args: ["-I", "-B", "-X", "utf8", "-m", "harness_agent", "acp"],
      env: {},
    },
  };
  const config = { manifestUrl: "http://127.0.0.1:1/agent-manifest.json", version: "", versionRange: ">=0.2.0-0 <0.3.0" };

  // Offline / unreachable background check -> silent, no throw.
  const offlineLogs: string[] = [];
  const offlineHandle = startKernelSync({
    environment: {},
    mode: "domain-write",
    initialResolution: activeResolution,
    config,
    baseDir,
    backgroundManifestTimeoutMs: 100,
    fetchImpl: () => Promise.reject(new Error("ECONNREFUSED")),
    log: message => offlineLogs.push(message),
  });
  expect(await offlineHandle.backgroundDone).toMatchObject({ status: "error" });
  expect(offlineLogs).toEqual([]);

  // Opt-out switches prevent any fetch invocation.
  let fetchCalls = 0;
  const countingFetch: typeof globalThis.fetch = () => {
    fetchCalls += 1;
    return Promise.reject(new Error("should not be called"));
  };
  for (const env of [
    { HARNESS_AUTO_UPDATE: "0" },
    { HARNESS_AGENT_DIR: "/custom/agent" },
    { CREATOR_ACP_EXECUTABLE: "/usr/local/bin/harness-agent" },
  ]) {
    const skipped = startKernelSync({
      environment: env,
      mode: "domain-write",
      initialResolution: activeResolution,
      config,
      baseDir,
      fetchImpl: countingFetch,
    });
    expect(await skipped.backgroundDone).toEqual({ status: "skipped" });
  }
  const echoSkipped = startKernelSync({
    environment: {},
    mode: "echo",
    initialResolution: activeResolution,
    config,
    baseDir,
    fetchImpl: countingFetch,
  });
  expect(await echoSkipped.backgroundDone).toEqual({ status: "skipped" });
  expect(fetchCalls).toBe(0);
});
