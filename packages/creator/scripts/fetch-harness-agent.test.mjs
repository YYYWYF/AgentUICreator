import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import {
  acquireDownloadLock,
  agentBaseDir,
  agentInstallDir,
  fetchAgent,
  loadManifest,
  parseFetchArgs,
  pruneOldVersions,
  readCurrentPointer,
  satisfiesVersionRange,
  syncVersionedAgent,
  validateManifest,
  versionDirName,
} from "./fetch-harness-agent.mjs";

const roots = [];
const servers = [];
afterEach(async () => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  for (const server of servers.splice(0)) await new Promise(resolve => server.close(resolve));
});

function tempRoot() {
  const root = fs.mkdtempSync(path.join(tmpdir(), "agent-fetch space "));
  roots.push(root);
  return root;
}

const tarCommand = process.platform === "win32" ? "tar.exe" : "tar";

/** Build a minimal npm-style tarball whose `package/` tree satisfies the bundle contract. */
function buildFixture({
  version = "0.2.0-beta.1",
  platform = process.platform,
  arch = process.arch,
  fileName = "",
  markerContent = "stub",
} = {}) {
  const root = tempRoot();
  const pkg = path.join(root, "package");
  const interpreter = platform === "win32"
    ? path.join(pkg, "python", "python.exe")
    : path.join(pkg, "python", "bin", "python3");
  fs.mkdirSync(path.dirname(interpreter), { recursive: true });
  fs.mkdirSync(path.join(pkg, "bin"), { recursive: true });
  fs.writeFileSync(interpreter, markerContent);
  fs.writeFileSync(path.join(pkg, "bin", "harness-agent"), markerContent);
  fs.writeFileSync(
    path.join(pkg, "bundle-manifest.json"),
    JSON.stringify({ name: "harness-agent", version, platform, arch }, null, 2),
  );
  const resolvedFile = fileName || `harness-agent-${version}-${platform}-${arch}.tgz`;
  const tgzPath = path.join(root, resolvedFile);
  // Relative names + cwd: Windows bsdtar parses "D:\..." as host:path and fails.
  execFileSync(tarCommand, ["-czf", resolvedFile, "package"], { cwd: root });
  const bytes = fs.readFileSync(tgzPath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const manifest = {
    schemaVersion: 1,
    name: "@za38.03/harness-agent-win32-x64",
    version,
    platform,
    arch,
    file: resolvedFile,
    sha256,
    size: bytes.length,
    builtAt: "2026-12-23T00:00:00.000Z",
  };
  return { root, tgzPath, bytes, sha256, manifest };
}

/** Serve the manifest and tarball over HTTP so the download path is exercised end to end. */
function serve(fixture) {
  const hits = { manifest: 0, tarball: 0 };
  const server = http.createServer((request, response) => {
    if (request.url === "/agent-manifest.json") {
      hits.manifest += 1;
      response.end(JSON.stringify(fixture.manifest));
      return;
    }
    if (request.url === `/${fixture.manifest.file}`) {
      hits.tarball += 1;
      response.end(fixture.bytes);
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  servers.push(server);
  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ baseUrl: `http://127.0.0.1:${port}/`, hits });
    });
  });
}

test("agentInstallDir follows the directories the ACP discovery probes", () => {
  assert.equal(
    agentInstallDir({ platform: "win32", env: { LOCALAPPDATA: "C:\\Users\\demo\\AppData\\Local" }, home: "C:\\Users\\demo" }),
    path.win32.join("C:\\Users\\demo\\AppData\\Local", "HarnessWorkbench", "agent"),
  );
  assert.equal(
    agentInstallDir({ platform: "linux", env: {}, home: "/home/demo" }),
    path.posix.join("/home/demo", ".harness-workbench", "agent"),
  );
  assert.equal(
    agentInstallDir({ platform: "win32", env: { HARNESS_AGENT_DIR: "D:\\kernels\\agent" }, home: "" }),
    path.resolve("D:\\kernels\\agent"),
  );
});

test("parseFetchArgs resolves flag > environment > package.json and rejects unknown flags", () => {
  const config = { manifestUrl: "http://config/agent-manifest.json", version: "0.2.0-beta.1" };
  const fromConfig = parseFetchArgs([], { config, env: {} });
  assert.equal(fromConfig.manifestUrl, "http://config/agent-manifest.json");
  assert.equal(fromConfig.expectedVersion, "0.2.0-beta.1");

  const fromEnv = parseFetchArgs([], {
    config,
    env: { HARNESS_AGENT_MANIFEST_URL: "http://env/agent-manifest.json", HARNESS_AGENT_FROM_DIR: "D:\\share" },
  });
  assert.equal(fromEnv.manifestUrl, "http://env/agent-manifest.json");
  assert.equal(fromEnv.fromDir, path.resolve("D:\\share"));

  const fromFlag = parseFetchArgs(["--manifest", "http://flag/agent-manifest.json", "--force"], { config, env: {} });
  assert.equal(fromFlag.manifestUrl, "http://flag/agent-manifest.json");
  assert.equal(fromFlag.force, true);

  assert.throws(() => parseFetchArgs(["--nope"], { config, env: {} }), /未知参数/);
  assert.throws(() => parseFetchArgs(["--manifest"], { config, env: {} }), /缺少取值/);
});

test("validateManifest rejects traversal file names, bad hashes and foreign platforms", () => {
  const { manifest } = buildFixture();
  assert.equal(validateManifest(manifest).version, "0.2.0-beta.1");
  assert.throws(() => validateManifest({ ...manifest, file: "../escape.tgz" }), /只允许文件名/);
  assert.throws(() => validateManifest({ ...manifest, sha256: "xyz" }), /64 位十六进制/);
  assert.throws(() => validateManifest({ ...manifest, size: 0 }), /size 必须是正整数/);
  assert.throws(
    () => validateManifest(manifest, { platform: manifest.platform === "win32" ? "linux" : "win32", arch: manifest.arch }),
    /与本机/,
  );
});

test("fetchAgent installs from an offline directory, strips the package/ prefix and is idempotent", async () => {
  const fixture = buildFixture();
  const targetDir = path.join(tempRoot(), "agent");
  const logs = [];

  const first = await fetchAgent({
    manifest: fixture.manifest,
    fromDir: fixture.root,
    targetDir,
    expectedVersion: "0.2.0-beta.1",
    log: message => logs.push(message),
  });
  assert.equal(first.status, "installed");
  assert.equal(fs.existsSync(path.join(targetDir, "bundle-manifest.json")), true);
  assert.equal(fs.existsSync(path.join(targetDir, "package")), false);
  assert.match(fs.readFileSync(path.join(targetDir, ".installed-sha256"), "utf8"), new RegExp(fixture.sha256));

  const second = await fetchAgent({ manifest: fixture.manifest, fromDir: fixture.root, targetDir });
  assert.equal(second.status, "up-to-date");

  const forced = await fetchAgent({ manifest: fixture.manifest, fromDir: fixture.root, targetDir, force: true });
  assert.equal(forced.status, "installed");
});

test("fetchAgent downloads over HTTP once and skips the tarball when the marker matches", async () => {
  const fixture = buildFixture();
  const { baseUrl, hits } = await serve(fixture);
  const manifest = await loadManifest({ manifestUrl: `${baseUrl}agent-manifest.json` });
  const targetDir = path.join(tempRoot(), "agent");

  await fetchAgent({ manifest, manifestUrl: `${baseUrl}agent-manifest.json`, targetDir });
  assert.deepEqual(hits, { manifest: 1, tarball: 1 });

  const again = await fetchAgent({ manifest, manifestUrl: `${baseUrl}agent-manifest.json`, targetDir });
  assert.equal(again.status, "up-to-date");
  assert.deepEqual(hits, { manifest: 1, tarball: 1 });
});

test("fetchAgent keeps the previous kernel when the payload does not match the manifest", async () => {
  const fixture = buildFixture();
  const targetDir = path.join(tempRoot(), "agent");
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, "bundle-manifest.json"), JSON.stringify({ version: "0.2.0-beta.0" }));
  fs.writeFileSync(path.join(targetDir, ".installed-sha256"), `${"0".repeat(64)}  0.2.0-beta.0\n`);

  const tampered = { ...fixture.manifest, sha256: "f".repeat(64) };
  await assert.rejects(
    fetchAgent({ manifest: tampered, fromDir: fixture.root, targetDir, force: true }),
    /SHA-256 不符/,
  );
  assert.match(fs.readFileSync(path.join(targetDir, ".installed-sha256"), "utf8"), /0\.2\.0-beta\.0/);
  assert.equal(fs.readFileSync(path.join(targetDir, "bundle-manifest.json"), "utf8").includes("0.2.0-beta.0"), true);

  const oversized = { ...fixture.manifest, size: fixture.manifest.size + 1 };
  await assert.rejects(
    fetchAgent({ manifest: oversized, fromDir: fixture.root, targetDir, force: true }),
    /大小不符/,
  );
  assert.match(fs.readFileSync(path.join(targetDir, ".installed-sha256"), "utf8"), /0\.2\.0-beta\.0/);
});

test("fetchAgent refuses a manifest whose version differs from the Creator pin", async () => {
  const fixture = buildFixture({ version: "0.2.0-beta.2" });
  await assert.rejects(
    fetchAgent({
      manifest: fixture.manifest,
      fromDir: fixture.root,
      targetDir: path.join(tempRoot(), "agent"),
      expectedVersion: "0.2.0-beta.1",
    }),
    /与期望版本 0\.2\.0-beta\.1 不一致/,
  );
});

test("satisfiesVersionRange supports 0.2.x prereleases while blocking 0.1.x and 0.3.0-alpha", () => {
  const range = ">=0.2.0-0 <0.3.0";
  assert.equal(satisfiesVersionRange("0.2.0-beta.1", range), true);
  assert.equal(satisfiesVersionRange("0.2.0", range), true);
  assert.equal(satisfiesVersionRange("0.2.1-beta.1", range), true);
  assert.equal(satisfiesVersionRange("0.2.1", range), true);
  assert.equal(satisfiesVersionRange("0.2.99", range), true);
  assert.equal(satisfiesVersionRange("0.1.9", range), false);
  assert.equal(satisfiesVersionRange("0.3.0-0", range), false);
  assert.equal(satisfiesVersionRange("0.3.0-alpha.1", range), false);
  assert.equal(satisfiesVersionRange("0.3.0", range), false);
  assert.equal(satisfiesVersionRange("1.0.0", range), false);
  assert.equal(satisfiesVersionRange("not-a-semver", range), false);

  assert.equal(satisfiesVersionRange("0.2.0-beta.1", ">=0.2.0 <0.3.0"), false);
  assert.equal(satisfiesVersionRange("0.2.0", ">=0.2.0 <0.3.0"), true);
  assert.equal(satisfiesVersionRange("0.2.5", "^0.2.0 || ^0.4.0"), true);
  assert.equal(satisfiesVersionRange("0.4.1", "^0.2.0 || ^0.4.0"), true);
  assert.equal(satisfiesVersionRange("0.3.0", "^0.2.0 || ^0.4.0"), false);
});

test("syncVersionedAgent installs into versions/<ver>-<sha8>, upgrades, handles same-version rebuild, rolls back with 0 download, and GC keeps 2", async () => {
  const v020 = buildFixture({ version: "0.2.0", markerContent: "v020" });
  const v021a = buildFixture({ version: "0.2.1", markerContent: "v021-build-a" });
  const v021b = buildFixture({ version: "0.2.1", markerContent: "v021-build-b" });
  const v030 = buildFixture({ version: "0.3.0", markerContent: "v030-breaking" });

  let activeFixture = v020;
  const tarballs = new Map([
    [v020.manifest.file, v020.bytes],
    [v021a.manifest.file, v021a.bytes],
  ]);
  const hits = { manifest: 0, tarball: 0 };
  const server = http.createServer((request, response) => {
    if (request.url === "/agent-manifest.json") {
      hits.manifest += 1;
      response.end(JSON.stringify(activeFixture.manifest));
      return;
    }
    const name = (request.url ?? "").replace(/^\//u, "");
    const payload = tarballs.get(name);
    if (payload) {
      hits.tarball += 1;
      response.end(payload);
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  servers.push(server);
  const baseUrl = await new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}/`));
  });

  const baseDir = path.join(tempRoot(), "HarnessWorkbench");
  const range = ">=0.2.0-0 <0.3.0";

  // 1. Fresh install 0.2.0
  const m1 = await loadManifest({ manifestUrl: `${baseUrl}agent-manifest.json` });
  const r1 = await syncVersionedAgent({
    manifest: m1,
    manifestUrl: `${baseUrl}agent-manifest.json`,
    baseDir,
    versionRange: range,
    keep: 2,
  });
  assert.equal(r1.status, "installed");
  assert.equal(r1.dirName, versionDirName("0.2.0", v020.sha256));
  assert.equal(readCurrentPointer(baseDir)?.dir, r1.dirName);
  assert.equal(hits.tarball, 1);

  // 2. Idempotent up-to-date check
  const r2 = await syncVersionedAgent({
    manifest: m1,
    manifestUrl: `${baseUrl}agent-manifest.json`,
    baseDir,
    versionRange: range,
    keep: 2,
  });
  assert.equal(r2.status, "up-to-date");
  assert.equal(hits.tarball, 1);

  // 3. Upgrade 0.2.0 -> 0.2.1 (build A) while 0.2.0 is active; both retained (keep = 2)
  activeFixture = v021a;
  const m2 = await loadManifest({ manifestUrl: `${baseUrl}agent-manifest.json` });
  const r3 = await syncVersionedAgent({
    manifest: m2,
    manifestUrl: `${baseUrl}agent-manifest.json`,
    baseDir,
    versionRange: range,
    keep: 2,
    activeDirName: r1.dirName,
  });
  assert.equal(r3.status, "installed");
  assert.equal(readCurrentPointer(baseDir)?.version, "0.2.1");
  assert.equal(readCurrentPointer(baseDir)?.dir, versionDirName("0.2.1", v021a.sha256));
  assert.equal(fs.existsSync(r1.targetDir), true);
  assert.equal(fs.existsSync(r3.targetDir), true);
  assert.equal(hits.tarball, 2);

  // 4. Same-version hotfix rebuild (0.2.1 build B with different SHA) installs alongside without collision,
  //    and GC removes oldest 0.2.0 (leaving 0.2.1-build-a + 0.2.1-build-b = 2 dirs).
  activeFixture = v021b;
  tarballs.set(v021b.manifest.file, v021b.bytes);
  const m3 = await loadManifest({ manifestUrl: `${baseUrl}agent-manifest.json` });
  const r4 = await syncVersionedAgent({
    manifest: m3,
    manifestUrl: `${baseUrl}agent-manifest.json`,
    baseDir,
    versionRange: range,
    keep: 2,
    activeDirName: r3.dirName,
  });
  assert.equal(r4.status, "installed");
  assert.notEqual(r4.dirName, r3.dirName);
  assert.equal(readCurrentPointer(baseDir)?.sha256, v021b.sha256);
  assert.equal(fs.existsSync(r1.targetDir), false);
  assert.equal(fs.existsSync(r3.targetDir), true);
  assert.equal(fs.existsSync(r4.targetDir), true);
  assert.equal(hits.tarball, 3);

  // 5. Instant zero-download rollback to cached 0.2.1 build A
  activeFixture = v021a;
  const m4 = await loadManifest({ manifestUrl: `${baseUrl}agent-manifest.json` });
  const r5 = await syncVersionedAgent({
    manifest: m4,
    manifestUrl: `${baseUrl}agent-manifest.json`,
    baseDir,
    versionRange: range,
    keep: 2,
  });
  assert.equal(r5.status, "switched");
  assert.equal(readCurrentPointer(baseDir)?.sha256, v021a.sha256);
  assert.equal(hits.tarball, 3);

  // 6. Breaking 0.3.0 is rejected without touching current.json
  const r6 = await syncVersionedAgent({
    manifest: v030.manifest,
    fromDir: v030.root,
    baseDir,
    versionRange: range,
    keep: 2,
    throwOnIncompatible: false,
  });
  assert.equal(r6.status, "incompatible");
  assert.equal(readCurrentPointer(baseDir)?.sha256, v021a.sha256);
});

test("acquireDownloadLock prevents duplicate downloads and recovers stale locks; pruneOldVersions protects active dir and skips EPERM locks", async () => {
  const fixture = buildFixture({ version: "0.2.2", markerContent: "v022" });
  const baseDir = path.join(tempRoot(), "HarnessWorkbench");
  const versionsDir = path.join(baseDir, "versions");
  const dirName = versionDirName("0.2.2", fixture.sha256);

  // Active lock held by current live PID blocks concurrent sync cleanly.
  const held = acquireDownloadLock(versionsDir, dirName);
  assert.equal(held.acquired, true);
  const busy = await syncVersionedAgent({
    manifest: fixture.manifest,
    fromDir: fixture.root,
    baseDir,
    versionRange: ">=0.2.0-0 <0.3.0",
  });
  assert.equal(busy.status, "busy");
  held.release();

  // Stale lock from dead PID is recovered automatically.
  fs.writeFileSync(
    path.join(versionsDir, `.download-${dirName}.lock`),
    JSON.stringify({ pid: 99999999, startedAt: Date.now() - 60_000 }),
  );
  const recovered = await syncVersionedAgent({
    manifest: fixture.manifest,
    fromDir: fixture.root,
    baseDir,
    versionRange: ">=0.2.0-0 <0.3.0",
  });
  assert.equal(recovered.status, "installed");

  // Create extra dirs + stale staging dir; verify activeDirName protection & Windows EPERM tolerance.
  const activeDir = "0.2.0-aaaaaaaa";
  const lockedOldDir = "0.2.0-bbbbbbbb";
  const removableDir = "0.2.0-cccccccc";
  const staleStaging = ".staging-99999999-1000";
  for (const name of [activeDir, lockedOldDir, removableDir, staleStaging]) {
    fs.mkdirSync(path.join(versionsDir, name), { recursive: true });
  }
  const gc = pruneOldVersions({
    baseDir,
    keep: 2,
    protectDirs: [activeDir],
    removeDir: target => {
      if (path.basename(target) === lockedOldDir) {
        const error = new Error("EPERM: resource busy or locked");
        error.code = "EPERM";
        throw error;
      }
      fs.rmSync(target, { recursive: true, force: true });
    },
  });
  assert.equal(fs.existsSync(path.join(versionsDir, dirName)), true);
  assert.equal(fs.existsSync(path.join(versionsDir, activeDir)), true);
  assert.equal(fs.existsSync(path.join(versionsDir, removableDir)), false);
  assert.equal(fs.existsSync(path.join(versionsDir, staleStaging)), false);
  assert.deepEqual(gc.skippedLocked, [lockedOldDir]);
  assert.equal(agentBaseDir({ platform: "win32", env: { LOCALAPPDATA: "C:\\Users\\demo\\AppData\\Local" }, home: "C:\\Users\\demo" }),
    path.win32.join("C:\\Users\\demo\\AppData\\Local", "HarnessWorkbench"));
});
