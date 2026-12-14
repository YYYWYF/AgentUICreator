import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

import { checkAssistantUiAgUiCompatibility } from "../../../scripts/check-assistant-ui-agui-compat.mjs";
import {
  checkAssistantUiLangGraphInstalledCompatibility,
  checkAssistantUiLangGraphPackageCompatibility,
  checkAssistantUiLangGraphSourceCompatibility} from "../../../scripts/check-assistant-ui-langgraph-compat.mjs";
import { checkAgUiLockfile } from "../../../scripts/check-ag-ui-lockfile.mjs";
import { main as generateReport } from "../../../scripts/generate-assistant-ui-upgrade-report.mjs";
import { checkGenerativeUiResource } from "../../../scripts/check-generative-ui-resource.mjs";
import { packageManifestMismatches, updatePackageManifests } from "../../../scripts/assistant-ui-workspace-packages.mjs";
import { main as syncGenerativeUi } from "../../creator/operator/scripts/source-catalog/sync-generative-ui-upstream.mjs";
import {
  ensureSourceCache,
  main as updateAssistantUi,
  remoteMainRevision,
  generativeUiReleaseRevision} from "../../../scripts/update-assistant-ui.mjs";

const execFileAsync = promisify(execFileCallback);
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const guardScript = path.join(packageRoot, "scripts/check-assistant-ui-revision.mjs");
const workspaceRoot = path.resolve(packageRoot, "../..");
const temporaryRoots = [];

function agUiCompatibilityFixture() {
  return {
    compatible: true,
    status: "PASS",
    reactAgUiVersion: "0.0.60",
    reactAgUiClientRange: "^0.0.59",
    pinnedClientVersion: "0.0.59",
  };
}

async function git(root, args) {
  return (await execFileAsync("git", ["-C", root, ...args], {
    cwd: root,
    encoding: "utf8",
  })).stdout.trim();
}

async function createGitFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "assistant-ui-upgrade-drill-"));
  temporaryRoots.push(root);
  await git(root, ["init", "--quiet"]);
  await git(root, ["config", "user.email", "assistant-ui-upgrade@example.invalid"]);
  await git(root, ["config", "user.name", "assistant-ui-upgrade-test"]);
  return root;
}

async function writeFixtureFile(root, relativePath, content) {
  if (relativePath === "assistant-ui-upgrade-target.json") {
    const target = JSON.parse(content);
    target.packages["@assistant-ui/react-lexical"] ??= "0.2.15";
    content = JSON.stringify(target, null, 2);
  }
  const filePath = path.join(root, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
  return filePath;
}

function langGraphPackageManifestFixture(version = "0.14.30") {
  return {
    name: "@assistant-ui/react-langgraph",
    version,
    dependencies: {
      "@assistant-ui/core": "^0.3.20",
      "@assistant-ui/react-langchain": "^0.0.32",
      "@assistant-ui/store": "^0.3.14",
      "assistant-stream": "^0.3.44",
    },
  };
}

function packageArtifactFixture(name, version) {
  if (name === "@assistant-ui/react-lexical") return {
    manifest: { name, version, peerDependencies: {
      "@assistant-ui/react": ">=0.0.0",
      ...Object.fromEntries(["lexical", "@lexical/react", "@lexical/utils", "@lexical/history", "@lexical/plain-text"].map(name => [name, "^0.52.0"])),
    } }, types: "", source: "mock lexical package",
  };
  if (name === "@assistant-ui/react-langgraph") {
    return {
      manifest: langGraphPackageManifestFixture(version),
      types: "export { convertLangChainMessages }; export type { LangChainMessage };",
      source: `npm tarball ${name}@${version}`,
    };
  }
  return {
    manifest: { name, version },
    types: "export { convertExternalMessages as unstable_convertExternalMessages };",
    source: `npm tarball ${name}@${version}`,
  };
}

function langGraphSourceFixture(version = "0.15.0-canary.1") {
  return {
    packageManifest: {
      ...langGraphPackageManifestFixture(version),
    },
    langGraphIndex: "export { convertLangChainMessages }; export type { LangChainMessage };",
    reactIndex: "export { convertExternalMessages as unstable_convertExternalMessages };",
  };
}

async function createReportFixture(root) {
  await writeFixtureFile(root, "assistant-ui-upgrade-target.json", JSON.stringify({
    packages: {
      "@assistant-ui/react": "0.15.21",
      "@assistant-ui/react-ag-ui": "0.0.60",
      "@assistant-ui/react-langgraph": "0.14.29",
      "@assistant-ui/react-markdown": "0.14.16",
    },
    agUi: {
      "@ag-ui/client": "0.0.59",
    },
  }, null, 2));
  await writeFixtureFile(root, "packages/plugins/src/internal/vendor-generated/assistant-ui/UPSTREAM.json", JSON.stringify({ revision: "b".repeat(40) }, null, 2));
  await writeFixtureFile(root, "assistant-ui-upgrade-report.json", JSON.stringify({
    schemaVersion: 1,
    fromRevision: "a".repeat(40),
    toRevision: "a".repeat(40),
    packagesChanged: [],
    vendorFilesChanged: [],
    vendorFilesAdded: [],
    vendorFilesRemoved: [],
    vendorFilesRenamed: [],
    newTransitiveDependencies: [],
    newAvailableElements: [],
    newlyAdoptedElements: [],
    removedUpstreamElements: [],
    changedUpstreamElements: [],
    ignoredUpstreamElements: [],
    localFacadeFilesChanged: [],
    runtimeAdapterFilesChanged: [],
    pluginFilesChanged: [],
    appUIModelFilesChanged: [],
    creatorFilesChanged: [],
    testsChanged: [],
  }, null, 2));
  await writeFixtureFile(root, "assistant-ui-upgrade-impact.md", "before\n");
  await git(root, ["add", "."]);
  await git(root, ["commit", "--quiet", "-m", "fixture"]);
  return git(root, ["rev-parse", "HEAD"]);
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("assistant-ui upgrade drill", () => {
  it("passes when react-ag-ui keeps the pinned AG-UI client compatible", async () => {
    const repoRoot = await createGitFixture();
    const result = await checkAssistantUiAgUiCompatibility({
      repoRoot,
      fetchRegistry: false,
      packageManifest: {
        name: "@assistant-ui/react-ag-ui",
        version: "0.0.60",
        dependencies: { "@ag-ui/client": "^0.0.59" },
      },
      target: {
        packages: { "@assistant-ui/react-ag-ui": "0.0.60" },
        agUi: { "@ag-ui/client": "0.0.59" },
      },
    });

    expect(result).toMatchObject({
      compatible: true,
      status: "PASS",
      reactAgUiClientRange: "^0.0.59",
      pinnedClientVersion: "0.0.59",
    });
  });

  it("reports the published target range and resolved lock version together", async () => {
    const root = await createGitFixture();
    await writeFixtureFile(root, "pnpm-lock.yaml", [
      "packages:",
      "  '@ag-ui/client@0.0.59':",
      "    resolution: {}",
      "  '@assistant-ui/react-ag-ui@0.0.63':",
      "    resolution: {}",
      "snapshots:",
      "  '@ag-ui/client@0.0.59': {}",
    ].join("\n"));
    const result = await checkAssistantUiAgUiCompatibility({
      repoRoot: root,
      fetchRegistry: false,
      packageManifest: {
        name: "@assistant-ui/react-ag-ui",
        version: "0.0.63",
        dependencies: { "@ag-ui/client": "^0.0.59" },
      },
      target: {
        packages: { "@assistant-ui/react-ag-ui": "0.0.63" },
        agUi: { "@ag-ui/client": "0.0.59" },
      },
    });
    expect(result).toMatchObject({
      reactAgUiClientRange: "^0.0.59",
      resolvedClientVersions: ["0.0.59"],
      compatible: true,
    });
  });

  it("replaces stale failed compatibility metadata when generating the current report", async () => {
    const root = await createGitFixture();
    const baseGitSha = await createReportFixture(root);
    const targetPath = path.join(root, "assistant-ui-upgrade-target.json");
    const target = JSON.parse(await readFile(targetPath, "utf8"));
    target.packages["@assistant-ui/react-ag-ui"] = "0.0.63";
    await writeFile(targetPath, JSON.stringify(target));
    await writeFixtureFile(root, "packages/runtime/node_modules/@assistant-ui/react-ag-ui/package.json", JSON.stringify({
      name: "@assistant-ui/react-ag-ui", version: "0.0.63", dependencies: { "@ag-ui/client": "^0.0.59" },
    }));
    await writeFixtureFile(root, "pnpm-lock.yaml", "packages:\n  '@ag-ui/client@0.0.59':\n    resolution: {}\n");
    await writeFixtureFile(root, ".assistant-ui-update-session.json", JSON.stringify({
      baseGitSha,
      nextAgUiCompatibility: { compatible: false, reactAgUiVersion: "0.0.63" },
      resolvedAgUiClientVersions: ["0.0.59"],
      upstreamChangedFiles: [],
    }));
    await generateReport({ repoRoot: root });
    const report = JSON.parse(await readFile(path.join(root, "assistant-ui-upgrade-report.json"), "utf8"));
    const impact = await readFile(path.join(root, "assistant-ui-upgrade-impact.md"), "utf8");
    expect(report.cancellationCompatibility).toMatchObject({
      reactAgUiClientRange: "^0.0.59", resolvedAgUiClientVersions: ["0.0.59"], compatible: true,
    });
    expect(report.cancellationCompatibility.reasons).not.toContain("react-ag-ui AG-UI dependency is incompatible with the resolved @ag-ui/client");
    expect(impact).toContain("Target react-ag-ui range:\n^0.0.59");
    expect(impact).toContain("REVIEW REQUIRED");
    expect(impact).not.toContain("assistant-ui-upgrade-retained-evidence.md");
  });

  it("requires review when react-ag-ui raises the AG-UI dependency floor", async () => {
    const result = await checkAssistantUiAgUiCompatibility({
      fetchRegistry: false,
      packageManifest: {
        name: "@assistant-ui/react-ag-ui",
        version: "0.0.61",
        dependencies: { "@ag-ui/client": "^0.0.60" },
      },
      target: {
        packages: { "@assistant-ui/react-ag-ui": "0.0.61" },
        agUi: { "@ag-ui/client": "0.0.59" },
      },
    });

    expect(result).toMatchObject({
      compatible: false,
      status: "REVIEW REQUIRED",
      reactAgUiClientRange: "^0.0.60",
      pinnedClientVersion: "0.0.59",
    });
    expect(result.message).toContain("Review HTTP cancellation boundary before upgrading.");
  });

  it("guards installed LangGraph exports, package version, and key lockfile dependencies", async () => {
    const packageManifest = {
      name: "@assistant-ui/react-langgraph",
      version: "0.14.29",
      dependencies: {
        "@assistant-ui/core": "^0.3.20",
        "@assistant-ui/react-langchain": "^0.0.32",
        "@assistant-ui/store": "^0.3.14",
        "assistant-stream": "^0.3.44",
      },
    };
    const lockfileText = [
      "packages:",
      "  '@assistant-ui/core@0.3.20':",
      "  '@assistant-ui/react@0.15.21':",
      "  '@assistant-ui/react-langchain@0.0.32':",
      "  '@assistant-ui/react-langgraph@0.14.29':",
      "  '@assistant-ui/store@0.3.14':",
      "  assistant-stream@0.3.44:",
      "",
      "snapshots:",
      "  '@assistant-ui/react-langgraph@0.14.29':",
      "    dependencies:",
      "      '@assistant-ui/core': 0.3.20",
      "      '@assistant-ui/react-langchain': 0.0.32",
      "      '@assistant-ui/store': 0.3.14",
      "      assistant-stream: 0.3.44",
    ].join("\n");
    const input = {
      target: { packages: { "@assistant-ui/react": "0.15.21", "@assistant-ui/react-langgraph": "0.14.29" } },
      packageManifest,
      langGraphIndex: "export { convertLangChainMessages }; export type { LangChainMessage };",
      reactIndex: "export { convertExternalMessages as unstable_convertExternalMessages };",
      reactPackageManifest: { name: "@assistant-ui/react", version: "0.15.21" },
      lockfileText,
    };

    await expect(checkAssistantUiLangGraphInstalledCompatibility(input)).resolves.toMatchObject({
      compatible: true,
      status: "PASS",
      packageVersion: "0.14.29",
      lockfileResolvedVersions: {
        "@assistant-ui/core": ["0.3.20"],
        "@assistant-ui/react": ["0.15.21"],
        "@assistant-ui/react-langchain": ["0.0.32"],
        "@assistant-ui/react-langgraph": ["0.14.29"],
        "@assistant-ui/store": ["0.3.14"],
        "assistant-stream": ["0.3.44"],
      },
    });

    const missingSnapshot = await checkAssistantUiLangGraphInstalledCompatibility({
      ...input,
      lockfileText: [
        "packages:",
        "  '@assistant-ui/react-langgraph@0.14.29':",
        "",
        "snapshots:",
      ].join("\n"),
    });
    expect(missingSnapshot).toMatchObject({ compatible: false, status: "REVIEW REQUIRED" });
    expect(missingSnapshot.reasons).toContain(
      "pnpm-lock.yaml has no @assistant-ui/react-langgraph@0.14.29 dependency snapshot.",
    );

    const incompatibleDependency = await checkAssistantUiLangGraphInstalledCompatibility({
      ...input,
      lockfileText: lockfileText.replace(
        "      '@assistant-ui/react-langchain': 0.0.32",
        "      '@assistant-ui/react-langchain': 0.1.0",
      ),
    });
    expect(incompatibleDependency).toMatchObject({ compatible: false, status: "REVIEW REQUIRED" });
    expect(incompatibleDependency.reasons).toContain(
      "@assistant-ui/react-langgraph lockfile snapshot resolves @assistant-ui/react-langchain as 0.1.0, outside ^0.0.32.",
    );

    const missingCriticalDependency = await checkAssistantUiLangGraphInstalledCompatibility({
      ...input,
      packageManifest: {
        ...packageManifest,
        dependencies: Object.fromEntries(Object.entries(packageManifest.dependencies)
          .filter(([name]) => name !== "assistant-stream")),
      },
    });
    expect(missingCriticalDependency).toMatchObject({ compatible: false, status: "REVIEW REQUIRED" });
    expect(missingCriticalDependency.reasons).toContain(
      "@assistant-ui/react-langgraph is missing required dependency declarations: assistant-stream.",
    );

    const packageVersionMismatch = await checkAssistantUiLangGraphInstalledCompatibility({
      ...input,
      target: { packages: { ...input.target.packages, "@assistant-ui/react-langgraph": "0.14.30" } },
    });
    expect(packageVersionMismatch).toMatchObject({ compatible: false, status: "REVIEW REQUIRED" });
    expect(packageVersionMismatch.reasons).toContain(
      "Inspected package version 0.14.29 does not match pinned 0.14.30.",
    );
  });

  it("checks GitHub source API seams without comparing the source version to npm target", async () => {
    const result = await checkAssistantUiLangGraphSourceCompatibility({
      packageManifest: {
        name: "@assistant-ui/react-langgraph",
        version: "0.15.0-canary.1",
        dependencies: {
          "@assistant-ui/core": "^0.3.20",
          "@assistant-ui/react-langchain": "^0.0.32",
          "@assistant-ui/store": "^0.3.14",
          "assistant-stream": "^0.3.44",
        },
      },
      langGraphIndex: "export { convertLangChainMessages }; export type { LangChainMessage };",
      reactIndex: "export { convertExternalMessages as unstable_convertExternalMessages };",
    });

    expect(result).toMatchObject({
      compatible: true,
      status: "PASS",
      exports: {
        convertLangChainMessages: true,
        LangChainMessage: true,
        unstable_convertExternalMessages: true,
      },
    });
    expect(result).not.toHaveProperty("packageVersion");

    const publishedLockfileText = [
      "packages:",
      "  '@assistant-ui/core@0.3.20':",
      "  '@assistant-ui/react@0.15.22':",
      "  '@assistant-ui/react-langchain@0.0.32':",
      "  '@assistant-ui/react-langgraph@0.14.30':",
      "  '@assistant-ui/store@0.3.14':",
      "  assistant-stream@0.3.44:",
      "",
      "snapshots:",
      "  '@assistant-ui/react-langgraph@0.14.30':",
      "    dependencies:",
      "      '@assistant-ui/core': 0.3.20",
      "      '@assistant-ui/react-langchain': 0.0.32",
      "      '@assistant-ui/store': 0.3.14",
      "      assistant-stream: 0.3.44",
    ].join("\n");
    const publishedPackageInput = {
      target: { packages: { "@assistant-ui/react": "0.15.22", "@assistant-ui/react-langgraph": "0.14.30" } },
      packageManifest: { ...langGraphPackageManifestFixture("0.14.30") },
      langGraphTypes: "export { convertLangChainMessages }; export type { LangChainMessage };",
      reactPackageManifest: { name: "@assistant-ui/react", version: "0.15.22" },
      reactTypes: "export { convertExternalMessages as unstable_convertExternalMessages };",
      lockfileText: publishedLockfileText,
    };
    const publishedPackage = await checkAssistantUiLangGraphPackageCompatibility(publishedPackageInput);
    expect(publishedPackage).toMatchObject({
      compatible: true,
      status: "PASS",
      packageVersion: "0.14.30",
      expectedVersion: "0.14.30",
    });

    const sourcePasses = await checkAssistantUiLangGraphSourceCompatibility(langGraphSourceFixture());
    const npmTargetMissingConverter = await checkAssistantUiLangGraphPackageCompatibility({
      ...publishedPackageInput,
      langGraphTypes: "export type { LangChainMessage };",
    });
    expect(sourcePasses).toMatchObject({ compatible: true, status: "PASS" });
    expect(npmTargetMissingConverter).toMatchObject({ compatible: false, status: "REVIEW REQUIRED" });
    expect(npmTargetMissingConverter.reasons).toContain(
      "Published @assistant-ui/react-langgraph@0.14.30 does not export convertLangChainMessages.",
    );

    const npmReactTargetMissingExternalConverter = await checkAssistantUiLangGraphPackageCompatibility({
      ...publishedPackageInput,
      reactTypes: "export {}",
    });
    expect(npmReactTargetMissingExternalConverter).toMatchObject({ compatible: false, status: "REVIEW REQUIRED" });
    expect(npmReactTargetMissingExternalConverter.reasons).toContain(
      "Published @assistant-ui/react@0.15.22 does not export unstable_convertExternalMessages.",
    );

    for (const [langGraphIndex, reactIndex, expectedReason] of [
      ["export type { LangChainMessage };", "export { unstable_convertExternalMessages };", "does not export convertLangChainMessages"],
      ["export { convertLangChainMessages }; export type { LangChainMessageChunk };", "export { unstable_convertExternalMessages };", "does not export LangChainMessage"],
      ["export { convertLangChainMessages }; export type { LangChainMessage };", "export {}", "does not export unstable_convertExternalMessages"],
    ]) {
      const incompatible = await checkAssistantUiLangGraphSourceCompatibility({
        packageManifest: {
          name: "@assistant-ui/react-langgraph",
          version: "0.15.0-canary.1",
          dependencies: {
            "@assistant-ui/core": "^0.3.20",
            "@assistant-ui/react-langchain": "^0.0.32",
            "@assistant-ui/store": "^0.3.14",
            "assistant-stream": "^0.3.44",
          },
        },
        langGraphIndex,
        reactIndex,
      });
      expect(incompatible).toMatchObject({ compatible: false, status: "REVIEW REQUIRED" });
      expect(incompatible.reasons.join("\n")).toContain(expectedReason);
    }
  });

  it("requires re-audit when a compatible react-ag-ui dependency range changes", async () => {
    const root = await createGitFixture();
    const baseGitSha = await createReportFixture(root);
    await writeFixtureFile(root, ".assistant-ui-update-session.json", JSON.stringify({
      baseGitSha,
      fromRevision: "a".repeat(40),
      toRevision: "b".repeat(40),
      previousAgUi: { "@ag-ui/client": "0.0.59" },
      previousAgUiCompatibility: {
        reactAgUiVersion: "0.0.60",
        reactAgUiClientRange: "^0.0.59",
        pinnedClientVersion: "0.0.59",
        compatible: true,
      },
      nextAgUiCompatibility: {
        reactAgUiVersion: "0.0.61",
        reactAgUiClientRange: ">=0.0.59 <0.1.0",
        pinnedClientVersion: "0.0.59",
        compatible: true,
      },
      resolvedAgUiClientVersions: ["0.0.59"],
      upstreamChangedFiles: [],
    }, null, 2));

    await generateReport({ repoRoot: root });
    const report = JSON.parse(await readFile(path.join(root, "assistant-ui-upgrade-report.json"), "utf8"));
    const impact = await readFile(path.join(root, "assistant-ui-upgrade-impact.md"), "utf8");

    expect(report.cancellationCompatibility).toMatchObject({
      dependencyRangeChanged: true,
      duplicateClientVersions: false,
      reAuditRequired: true,
      status: "REVIEW REQUIRED",
      reasons: ["react-ag-ui AG-UI dependency range changed"],
    });
    expect(impact).toContain("Previous react-ag-ui range:\n^0.0.59");
    expect(impact).toContain("Target react-ag-ui range:\n>=0.0.59 <0.1.0");
    expect(impact).toContain("Resolved lockfile versions:\n0.0.59");
  });

  it.each(["AgUiThreadController.ts", "agUiThreadState.ts", "adapter/run-aggregator.ts"])("requires cancellation review when %s changes", async file => {
    const root = await createGitFixture();
    const baseGitSha = await createReportFixture(root);
    const upstreamFile = `packages/react-ag-ui/src/runtime/${file}`;
    await writeFixtureFile(root, ".assistant-ui-update-session.json", JSON.stringify({
      baseGitSha,
      upstreamChangedFiles: [upstreamFile],
      // This drill reviews upstream cancellation changes, not live npm metadata.
      nextAgUiCompatibility: agUiCompatibilityFixture(),
    }));
    await generateReport({ repoRoot: root });
    const report = JSON.parse(await readFile(path.join(root, "assistant-ui-upgrade-report.json"), "utf8"));
    expect(report.cancellationCompatibility.reAuditRequired).toBe(true);
    expect(report.cancellationCompatibility.reasons).toContain("cancellation-related upstream transport files changed");
    expect(report.cancellationCompatibility.cancellationTransport).toBe("UPSTREAM");
  });

  it("blocks an upgrade when the lockfile resolves multiple AG-UI client versions", async () => {
    const result = await checkAgUiLockfile({
      target: { agUi: { "@ag-ui/client": "0.0.59" } },
      lockfileText: [
        "packages:",
        "  '@ag-ui/client@0.0.59':",
        "    resolution: {}",
        "  '@ag-ui/client@0.0.63':",
        "    resolution: {}",
        "snapshots:",
        "  '@ag-ui/client@0.0.59': {}",
        "  '@ag-ui/client@0.0.63': {}",
      ].join("\n"),
    });

    expect(result).toMatchObject({
      passed: false,
      duplicateClientVersions: true,
      resolvedAgUiClientVersions: ["0.0.59", "0.0.63"],
    });
    expect(result.message).toContain("Multiple @ag-ui/client versions are resolved:");
    expect(result.message).toContain("HTTP cancellation boundary targets 0.0.59.");
  });

  it("passes the lockfile guard when only the pinned AG-UI client is resolved", async () => {
    const result = await checkAgUiLockfile({
      target: { agUi: { "@ag-ui/client": "0.0.59" } },
      lockfileText: [
        "packages:",
        "  '@ag-ui/client@0.0.59':",
        "    resolution: {}",
        "snapshots:",
        "  '@ag-ui/client@0.0.59': {}",
      ].join("\n"),
    });

    expect(result).toMatchObject({
      passed: true,
      duplicateClientVersions: false,
      resolvedAgUiClientVersions: ["0.0.59"],
    });
  });

  it("reads pnpm 8 package keys and keeps duplicate-version detection", async () => {
    const input = { target: { agUi: { "@ag-ui/client": "0.0.59" } } };
    const lockfileText = "lockfileVersion: '6.0'\npackages:\n  '/@ag-ui/client@0.0.59':\n    resolution: {}\n";
    await expect(checkAgUiLockfile({ ...input, lockfileText })).resolves.toMatchObject({ passed: true, resolvedAgUiClientVersions: ["0.0.59"] });
    await expect(checkAgUiLockfile({ ...input, lockfileText: `${lockfileText}  '/@ag-ui/client@0.0.63':\n    resolution: {}\n` })).resolves.toMatchObject({ passed: false, duplicateClientVersions: true });
  });

  it("resolves remote main B when a local source cache is still at A", async () => {
    const localA = "a".repeat(40);
    const remoteB = "b".repeat(40);
    let cacheRevision = localA;
    const calls = [];
    const gitRunner = async (_root, args) => {
      calls.push(args);
      if (args[0] === "ls-remote") return `${remoteB}\trefs/heads/main`;
      if (args[0] === "fetch" && args[2] === "main") {
        cacheRevision = remoteB;
        return "";
      }
      if (args[0] === "cat-file" && args[2] === `${remoteB}^{commit}` && cacheRevision === remoteB) {
        return "";
      }
      throw new Error(`unexpected git call: ${args.join(" ")}`);
    };

    const resolved = await remoteMainRevision({ repoRoot: "/tmp/agent-ui-upgrade-test", gitRunner });
    await ensureSourceCache("/tmp/stale-assistant-ui", resolved, {
      repoRoot: "/tmp/agent-ui-upgrade-test",
      gitRunner,
    });

    expect(resolved).toBe(remoteB);
    expect(calls[0]).toEqual([
      "ls-remote",
      "https://github.com/assistant-ui/assistant-ui.git",
      "refs/heads/main",
    ]);
    expect(cacheRevision).toBe(remoteB);
  });

  it("resolves the exact Generative UI release tag, including annotated tags", async () => {
    const release = "b".repeat(40);
    const tagObject = "a".repeat(40);
    const revision = await generativeUiReleaseRevision({
      version: "0.0.22",
      gitRunner: async (_root, args) => {
        expect(args).toContain("refs/tags/@assistant-ui/generative-ui@0.0.22^{}");
        return `${tagObject}\trefs/tags/@assistant-ui/generative-ui@0.0.22\n${release}\trefs/tags/@assistant-ui/generative-ui@0.0.22^{}`;
      },
    });
    expect(revision).toBe(release);
  });

  it("updates frozen transitive overrides with dependencies and detects override drift", async () => {
    const root = await createGitFixture();
    const file = await writeFixtureFile(root, "package.json", JSON.stringify({
      dependencies: { "@assistant-ui/core": "0.3.27" },
      pnpm: { overrides: { "@assistant-ui/core": "0.3.27", react: "19.1.1" } },
    }));
    const historical = await writeFixtureFile(root, "docs/verification/consumer/package.json", JSON.stringify({ dependencies: { "@assistant-ui/core": "0.3.27" } }));
    await writeFixtureFile(root, "examples/web-component-vue3/agent-ui/.generated/package.json", JSON.stringify({ dependencies: { "@assistant-ui/core": "0.3.27" } }));
    const packages = { "@assistant-ui/core": "0.3.29" };
    expect(await packageManifestMismatches(root, packages)).toHaveLength(2);
    await updatePackageManifests(root, packages);
    const manifest = JSON.parse(await readFile(file, "utf8"));
    expect(manifest.dependencies["@assistant-ui/core"]).toBe("0.3.29");
    expect(JSON.parse(await readFile(historical, "utf8")).dependencies["@assistant-ui/core"]).toBe("0.3.27");
    expect(manifest.pnpm.overrides).toEqual({ "@assistant-ui/core": "0.3.29", react: "19.1.1" });
    expect(await packageManifestMismatches(root, packages)).toEqual([]);
  });

  it("requires review for an unsupported peer range before changing any manifest", async () => {
    const root = await createGitFixture();
    const exactPath = await writeFixtureFile(root, "packages/alpha/package.json", JSON.stringify({
      dependencies: { "@assistant-ui/generative-ui": "0.0.21" },
    }));
    await writeFixtureFile(root, "packages/zeta/package.json", JSON.stringify({
      peerDependencies: { "@assistant-ui/generative-ui": ">=0.0.21 <0.1" },
    }));
    const before = await readFile(exactPath, "utf8");
    await expect(updatePackageManifests(root, { "@assistant-ui/generative-ui": "0.0.22" }))
      .rejects.toThrow("Unsupported peer policy");
    expect(await readFile(exactPath, "utf8")).toBe(before);
  });

  it("passes the revision guard without a sibling assistant-ui checkout", async () => {
    const target = JSON.parse(await readFile(path.join(workspaceRoot, "assistant-ui-upgrade-target.json"), "utf8"));
    const fakeBin = await mkdtemp(path.join(os.tmpdir(), "assistant-ui-revision-guard-git-"));
    temporaryRoots.push(fakeBin);
    await writeFile(
      path.join(fakeBin, "git"),
      `#!/bin/sh
if [ "$1" = "-C" ] && [ "$3" = "rev-parse" ]; then
  case "$4" in
${Object.entries(target.packageRevisions ?? {}).map(([name, revision]) => `    ${name}@${target.packages[name]}*) printf '%s\\n' '${revision}'; exit 0 ;;`).join("\n")}
  esac
fi
if [ "$1" = "-C" ] && [ "$3" = "cat-file" ]; then exit 0; fi
if [ "$1" = "-C" ] && [ "$3" = "ls-remote" ] && [ "$4" = "--tags" ]; then
  printf '%s\trefs/tags/@assistant-ui/generative-ui@${target.packages["@assistant-ui/generative-ui"]}\n' '${target.generativeUiReleaseRevision}'
  exit 0
fi
if [ "$1" = "ls-remote" ]; then
  printf '%s\\trefs/heads/main\\n' '${target.revision}'
  exit 0
fi
printf 'unexpected git invocation: %s\\n' "$*" >&2
exit 99
`,
      { encoding: "utf8", mode: 0o755 },
    );

    const environment = {
      ...process.env,
      PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ""}`,
    };
    delete environment.ASSISTANT_UI_REPO;

    await expect(execFileAsync("node", [guardScript], {
      cwd: workspaceRoot,
      env: environment,
      encoding: "utf8",
    })).resolves.toMatchObject({
      stdout: expect.stringContaining("assistant-ui vendor revision guard: OK"),
    });
  });

  it("fails before touching package or vendor files on a dirty worktree", async () => {
    const root = await createGitFixture();
    const unrelatedPath = await writeFixtureFile(root, "packages/creator/example.ts", "export const example = 1;\n");
    const packagePath = await writeFixtureFile(root, "packages/plugins/package.json", "{\"sentinel\":true}\n");
    const vendorPath = await writeFixtureFile(root, "packages/plugins/src/internal/vendor-generated/assistant-ui/UPSTREAM.json", "{\"sentinel\":true}\n");
    await git(root, ["add", "."]);
    await git(root, ["commit", "--quiet", "-m", "fixture"]);
    await writeFile(unrelatedPath, "export const example = 2;\n", "utf8");
    const packageBefore = await readFile(packagePath, "utf8");
    const vendorBefore = await readFile(vendorPath, "utf8");

    await expect(updateAssistantUi({ repoRoot: root, args: ["--skip-npm"] })).rejects.toThrow(
      "assistant-ui:update requires a clean worktree.\nCommit or stash unrelated changes before updating assistant-ui.",
    );
    expect(await readFile(packagePath, "utf8")).toBe(packageBefore);
    expect(await readFile(vendorPath, "utf8")).toBe(vendorBefore);
  });

  it("fails before changing package or vendor files when the next AG-UI range is incompatible", async () => {
    const root = await createGitFixture();
    await writeFixtureFile(root, "assistant-ui-upgrade-target.json", JSON.stringify({
      packages: {
        "@assistant-ui/react": "0.15.21",
        "@assistant-ui/react-ag-ui": "0.0.60",
        "@assistant-ui/react-langgraph": "0.14.29",
        "@assistant-ui/react-markdown": "0.14.16",
      },
      agUi: { "@ag-ui/client": "0.0.59" },
    }, null, 2));
    await writeFixtureFile(root, "packages/plugins/src/internal/vendor-generated/assistant-ui/UPSTREAM.json", JSON.stringify({ revision: "a".repeat(40) }, null, 2));
    const packagePath = await writeFixtureFile(root, "packages/plugins/package.json", JSON.stringify({
      dependencies: {
        "@assistant-ui/react": "0.15.21",
        "@assistant-ui/react-ag-ui": "0.0.60",
        "@assistant-ui/react-markdown": "0.14.16",
      },
    }, null, 2));
    const vendorPath = await writeFixtureFile(root, "packages/plugins/src/internal/vendor-generated/assistant-ui/elements.ts", "export const sentinel = true;\n");
    const targetPath = path.join(root, "assistant-ui-upgrade-target.json");
    await git(root, ["add", "."]);
    await git(root, ["commit", "--quiet", "-m", "fixture"]);

    const packageBefore = await readFile(packagePath, "utf8");
    const vendorBefore = await readFile(vendorPath, "utf8");
    const targetBefore = await readFile(targetPath, "utf8");

    await expect(updateAssistantUi({
      repoRoot: root,
      remoteRevisionResolver: async () => "b".repeat(40),
      sourceCacheEnsurer: async () => {},
      peerVersionsResolver: async () => ["0.52.0", "0.52.1", "0.53.0"],
      packageArtifactResolver: async (_repoRoot, name, version) => packageArtifactFixture(name, version),
      langGraphSourceResolver: async () => langGraphSourceFixture(),
      latestVersionResolver: async () => "0.0.61",
      compatibilityChecker: async ({ target }) => {
        const compatible = target.packages["@assistant-ui/react-ag-ui"] !== "0.0.61";
        return {
          compatible,
          message: compatible
            ? "assistant-ui AG-UI compatibility: PASS"
            : "REVIEW REQUIRED: incompatible AG-UI dependency",
        };
      },
      langGraphInstalledCompatibilityChecker: async () => ({
        compatible: true,
        status: "PASS",
        message: "LangGraph installed compatibility: PASS",
      }),
      langGraphSourceCompatibilityChecker: async () => ({
        compatible: true,
        status: "PASS",
        message: "LangGraph source API compatibility: PASS",
      }),
      langGraphPackageCompatibilityChecker: async () => ({
        compatible: true,
        status: "PASS",
        message: "LangGraph package compatibility: PASS",
      }),
    })).rejects.toThrow("incompatible AG-UI dependency");

    expect(await readFile(packagePath, "utf8")).toBe(packageBefore);
    expect(await readFile(vendorPath, "utf8")).toBe(vendorBefore);
    expect(await readFile(targetPath, "utf8")).toBe(targetBefore);
  });

  it("continues through vendor sync with the default lockfile checker", async () => {
    const root = await createGitFixture();
    const revision = "b".repeat(40);
    await writeFixtureFile(root, "assistant-ui-upgrade-target.json", JSON.stringify({
      packages: {
        "@assistant-ui/react": "0.15.21",
        "@assistant-ui/react-ag-ui": "0.0.60",
        "@assistant-ui/react-langgraph": "0.14.29",
        "@assistant-ui/react-markdown": "0.14.16",
      },
      agUi: { "@ag-ui/client": "0.0.59" },
    }, null, 2));
    await writeFixtureFile(root, "packages/plugins/src/internal/vendor-generated/assistant-ui/UPSTREAM.json", JSON.stringify({ revision }, null, 2));
    await writeFixtureFile(root, "packages/plugins/package.json", JSON.stringify({
      dependencies: {
        "@assistant-ui/react": "0.15.21",
        "@assistant-ui/react-ag-ui": "0.0.60",
        "@assistant-ui/react-langgraph": "0.14.29",
        "@assistant-ui/react-markdown": "0.14.16",
      },
    }, null, 2));
    await writeFixtureFile(root, "packages/runtime/package.json", JSON.stringify({
      dependencies: {
        "@assistant-ui/react": "0.15.21",
        "@assistant-ui/react-ag-ui": "0.0.60",
        "@assistant-ui/react-langgraph": "0.14.29",
      },
    }, null, 2));
    await writeFixtureFile(root, "pnpm-workspace.yaml", [
      "minimumReleaseAgeExclude:",
      "  - '@assistant-ui/react@0.15.21'",
      "  - '@assistant-ui/react-langgraph@0.14.29'",
      "",
    ].join("\n"));
    await writeFixtureFile(root, "pnpm-lock.yaml", [
      "lockfileVersion: '9.0'",
      "",
      "packages:",
      "  '@ag-ui/client@0.0.59':",
      "    resolution: {}",
      "",
      "snapshots:",
      "  '@ag-ui/client@0.0.59': {}",
      "",
    ].join("\n"));
    const lexicalConsumers = [
      ["packages/plugins/package.json", { peerDependencies: { lexical: "0.51.0", "@assistant-ui/react-lexical": "0.2.15" }, devDependencies: { lexical: "0.51.0", "@assistant-ui/react-lexical": "0.2.15" } }],
      ["examples/creator-host-sandbox/package.json", { dependencies: { lexical: "0.51.0", "@assistant-ui/react-lexical": "0.2.15" } }],
      ...["composer-input", "edit-composer"].map(suffix => [
        `packages/plugins/resources/registry/items/plugin/assistant-ui-lexical-${suffix}/item.json`,
        { packages: { lexical: "0.51.0", "@assistant-ui/react-lexical": "0.2.15" } },
      ]),
      ...["composer-input", "edit-composer"].map(suffix => [
        `packages/plugins/resources/registry/items/plugin/lexical-${suffix}/item.json`,
        { packages: { lexical: "0.51.0" } },
      ]),
    ];
    for (const [file, manifest] of lexicalConsumers) {
      const existing = file === "packages/plugins/package.json" ? JSON.parse(await readFile(path.join(root, file), "utf8")) : {};
      await writeFixtureFile(root, file, JSON.stringify({ ...existing, ...manifest }));
    }
    await git(root, ["add", "."]);
    await git(root, ["commit", "--quiet", "-m", "fixture"]);

    const commandCalls = [];
    const guardOrder = [];
    const requestedPackages = [];
    await updateAssistantUi({
      repoRoot: root,
      remoteRevisionResolver: async () => revision,
      sourceCacheEnsurer: async () => {},
      peerVersionsResolver: async () => ["0.52.0", "0.52.1", "0.53.0"],
      packageArtifactResolver: async (_repoRoot, name, version) => packageArtifactFixture(name, version),
      langGraphSourceResolver: async () => langGraphSourceFixture(),
      latestVersionResolver: async (_repoRoot, name) => {
        requestedPackages.push(name);
        return name === "@assistant-ui/react-langgraph"
          ? "0.14.30"
          : {
              "@assistant-ui/react-lexical": "0.3.0",
              "@assistant-ui/react": "0.15.21",
              "@assistant-ui/react-ag-ui": "0.0.60",
              "@assistant-ui/react-markdown": "0.14.16",
            }[name];
      },
      compatibilityChecker: async () => ({
        compatible: true,
        status: "PASS",
        reactAgUiClientRange: "^0.0.59",
        pinnedClientVersion: "0.0.59",
        message: "assistant-ui AG-UI compatibility: PASS",
      }),
      langGraphInstalledCompatibilityChecker: async ({ target }) => {
        guardOrder.push(`installed:${target.packages["@assistant-ui/react-langgraph"]}`);
        return {
          compatible: true,
          status: "PASS",
          message: "LangGraph installed compatibility: PASS",
        };
      },
      langGraphSourceCompatibilityChecker: async (source) => {
        guardOrder.push(`source:${source.packageManifest.version}`);
        expect(source.packageManifest.version).not.toBe("0.14.30");
        expect(source).not.toHaveProperty("target");
        return checkAssistantUiLangGraphSourceCompatibility(source);
      },
      langGraphPackageCompatibilityChecker: async ({ target, packageManifest }) => {
        guardOrder.push(`package:${packageManifest.version}`);
        expect(packageManifest.version).toBe(target.packages["@assistant-ui/react-langgraph"]);
        return {
          compatible: true,
          status: "PASS",
          message: "LangGraph package compatibility: PASS",
        };
      },
      commandRunner: async (file, args) => {
        commandCalls.push({ file, args });
        if (file === "pnpm" && args.join(" ") === "install --lockfile-only") {
          guardOrder.push("lockfile-install");
        }
        return { stdout: "", stderr: "" };
      },
    });

    for (const [file, manifest] of lexicalConsumers) {
      const updated = JSON.parse(await readFile(path.join(root, file), "utf8"));
      for (const field of Object.keys(manifest)) {
        expect(updated[field].lexical).toBe("0.52.1");
        if (manifest[field]["@assistant-ui/react-lexical"] !== undefined) {
          expect(updated[field]["@assistant-ui/react-lexical"]).toBe("0.3.0");
        } else expect(updated[field]).not.toHaveProperty("@assistant-ui/react-lexical");
      }
    }
    expect(await readFile(path.join(root, "assistant-ui-upgrade-target.json"), "utf8")).toContain('"@assistant-ui/react-lexical": "0.3.0"');
    const installIndex = commandCalls.findIndex(({ file, args }) =>
      file === "pnpm" && args.join(" ") === "install --lockfile-only",
    );
    const syncIndex = commandCalls.findIndex(({ file, args }) =>
      file === "pnpm" && args.includes("sync:assistant-ui-upstream"),
    );
    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(syncIndex).toBeGreaterThan(installIndex);
    expect(guardOrder).toEqual([
      "installed:0.14.29",
      "source:0.15.0-canary.1",
      "lockfile-install",
      "package:0.14.30",
    ]);
    expect(requestedPackages).toEqual(expect.arrayContaining([
      "@assistant-ui/react",
      "@assistant-ui/react-ag-ui",
      "@assistant-ui/react-langgraph",
      "@assistant-ui/react-markdown",
    ]));
    await expect(readFile(path.join(root, "packages/runtime/package.json"), "utf8"))
      .resolves.toContain('"@assistant-ui/react-langgraph": "0.14.30"');
    await expect(readFile(path.join(root, "assistant-ui-upgrade-target.json"), "utf8"))
      .resolves.toContain('"@assistant-ui/react-langgraph": "0.14.30"');
    await expect(readFile(path.join(root, "pnpm-workspace.yaml"), "utf8"))
      .resolves.toContain("'@assistant-ui/react-langgraph@0.14.30'");
  });

  it("builds a clean report from the base SHA plus explicit generated artifacts", async () => {
    const root = await createGitFixture();
    await writeFixtureFile(root, "assistant-ui-upgrade-target.json", JSON.stringify({
      packages: {
        "@assistant-ui/react": "0.15.21",
        "@assistant-ui/react-ag-ui": "0.0.60",
        "@assistant-ui/react-langgraph": "0.14.29",
        "@assistant-ui/react-markdown": "0.14.16",
      },
      agUi: {
        "@ag-ui/client": "0.0.59",
      },
    }, null, 2));
    await writeFixtureFile(root, "packages/plugins/src/internal/vendor-generated/assistant-ui/UPSTREAM.json", JSON.stringify({ revision: "b".repeat(40) }, null, 2));
    await writeFixtureFile(root, "examples/creator-host-sandbox/plugins/example.ts", "export const plugin = 'before';\n");
    await writeFixtureFile(root, "packages/creator/example.ts", "export const creator = 'unchanged';\n");
    await writeFixtureFile(root, "assistant-ui-upgrade-report.json", JSON.stringify({
      schemaVersion: 1,
      fromRevision: "a".repeat(40),
      toRevision: "a".repeat(40),
      packagesChanged: [],
      vendorFilesChanged: [],
      vendorFilesAdded: [],
      vendorFilesRemoved: [],
      vendorFilesRenamed: [],
      newTransitiveDependencies: [],
      newAvailableElements: [],
      newlyAdoptedElements: [],
      removedUpstreamElements: [],
      changedUpstreamElements: [],
      ignoredUpstreamElements: [],
      localFacadeFilesChanged: [],
      runtimeAdapterFilesChanged: [],
      pluginFilesChanged: [],
      appUIModelFilesChanged: [],
      creatorFilesChanged: [],
      testsChanged: [],
    }, null, 2));
    await writeFixtureFile(root, "assistant-ui-upgrade-impact.md", "before\n");
    await git(root, ["add", "."]);
    await git(root, ["commit", "--quiet", "-m", "fixture"]);
    const baseGitSha = await git(root, ["rev-parse", "HEAD"]);
    await writeFixtureFile(root, "examples/creator-host-sandbox/plugins/example.ts", "export const plugin = 'after';\n");
    await writeFixtureFile(root, "examples/creator-host-sandbox/plugins/generated.ts", "export const generated = true;\n");
    await writeFixtureFile(root, ".assistant-ui-update-session.json", JSON.stringify({
      baseGitSha,
      fromRevision: "a".repeat(40),
      toRevision: "b".repeat(40),
      previousAssistantUiPackages: { "@assistant-ui/react-langgraph": "0.14.29" },
      nextAgUiCompatibility: agUiCompatibilityFixture(),
      nextLangGraphSourceCompatibility: {
        packageName: "@assistant-ui/react-langgraph",
        compatible: true,
        status: "PASS",
        exports: {
          convertLangChainMessages: true,
          LangChainMessage: true,
          unstable_convertExternalMessages: true,
        },
      },
      nextLangGraphPackageCompatibility: {
        packageName: "@assistant-ui/react-langgraph",
        packageVersion: "0.14.29",
        reactPackageVersion: "0.15.21",
        expectedVersion: "0.14.29",
        compatible: true,
        status: "PASS",
        exports: {
          convertLangChainMessages: true,
          LangChainMessage: true,
          unstable_convertExternalMessages: true,
        },
        lockfileResolvedVersions: {
          "@assistant-ui/core": ["0.3.20"],
          "@assistant-ui/react": ["0.15.21"],
          "@assistant-ui/react-langchain": ["0.0.32"],
          "@assistant-ui/react-langgraph": ["0.14.29"],
          "@assistant-ui/store": ["0.3.14"],
          "assistant-stream": ["0.3.44"],
        },
      },
      generatedUntrackedArtifacts: ["examples/creator-host-sandbox/plugins/generated.ts"],
    }, null, 2));

    await generateReport({ repoRoot: root });
    const report = JSON.parse(await readFile(path.join(root, "assistant-ui-upgrade-report.json"), "utf8"));

    expect(report.fromRevision).toBe("a".repeat(40));
    expect(report.toRevision).toBe("b".repeat(40));
    expect(report.creatorFilesChanged).toEqual([]);
    expect(report.pluginFilesChanged).toEqual([
      "examples/creator-host-sandbox/plugins/example.ts",
      "examples/creator-host-sandbox/plugins/generated.ts",
    ]);
    expect(report.pluginFilesChanged).not.toContain("packages/creator/example.ts");
    expect(report.historyCompatibility).toMatchObject({
      packageName: "@assistant-ui/react-langgraph",
      converterSeam: "@assistant-ui/react-langgraph.convertLangChainMessages",
      externalMessageSeam: "@assistant-ui/react.unstable_convertExternalMessages",
      sourceCompatibility: { compatible: true, status: "PASS" },
      packageCompatibility: { compatible: true, status: "PASS" },
      publishedPackageExports: {
        convertLangChainMessages: true,
        LangChainMessage: true,
        unstable_convertExternalMessages: true,
      },
      status: "UNCHANGED",
      reAuditRequired: false,
    });
    const impact = await readFile(path.join(root, "assistant-ui-upgrade-impact.md"), "utf8");
    expect(impact).toContain("@assistant-ui/react-langgraph 0.14.29");
    expect(impact).toContain("@assistant-ui/react-langgraph.convertLangChainMessages");
    expect(impact).toContain("Source status:\nPASS");
    expect(impact).toContain("Published package / lockfile compatibility:\nPASS");
    expect(impact).toContain("Published package API exports:");
    expect(impact).toContain("@assistant-ui/react-langgraph.convertLangChainMessages: PASS");
    expect(impact).toContain("@assistant-ui/react.unstable_convertExternalMessages: PASS");
    expect(impact).toContain("LangChain / LangGraph persisted message conversion | UNCHANGED");

    const targetPath = path.join(root, "assistant-ui-upgrade-target.json");
    const changedTarget = JSON.parse(await readFile(targetPath, "utf8"));
    changedTarget.packages["@assistant-ui/react-langgraph"] = "0.14.30";
    await writeFile(targetPath, `${JSON.stringify(changedTarget, null, 2)}\n`, "utf8");
    const sessionPath = path.join(root, ".assistant-ui-update-session.json");
    const changedSession = JSON.parse(await readFile(sessionPath, "utf8"));
    changedSession.nextLangGraphPackageCompatibility.packageVersion = "0.14.30";
    changedSession.nextLangGraphPackageCompatibility.expectedVersion = "0.14.30";
    changedSession.nextLangGraphPackageCompatibility.lockfileResolvedVersions[
      "@assistant-ui/react-langgraph"
    ] = ["0.14.30"];
    await writeFile(sessionPath, `${JSON.stringify(changedSession, null, 2)}\n`, "utf8");

    await generateReport({ repoRoot: root });
    const changedReport = JSON.parse(await readFile(path.join(root, "assistant-ui-upgrade-report.json"), "utf8"));
    expect(changedReport.historyCompatibility).toMatchObject({
      previousVersion: "0.14.29",
      targetVersion: "0.14.30",
      versionChanged: true,
      reAuditRequired: true,
      status: "REVIEW REQUIRED",
    });
  });

  it("upgrades the Generative UI package while preserving the selected presentation source", async () => {
    const upstream = await createGitFixture();
    const root = await createGitFixture();
    const writeRelease = async (version, color) => {
      await writeFixtureFile(upstream, "packages/generative-ui/package.json", JSON.stringify({
        name: "@assistant-ui/generative-ui", version,
      }));
      await writeFixtureFile(upstream, "packages/ui/src/components/react/assistant-ui/elements/generative-ui.tsx", `export const release = "${version}";\n`);
      await writeFixtureFile(upstream, "packages/ui/src/lib/generative-ui-vocabulary-css.ts", `export const generativeUiVocabularyCss = { '[data-aui="button"]': { color: "${color}" } };\nexport const isDeclarationBlock = (value: Record<string, unknown>) => Object.values(value).every(entry => typeof entry === "string");\n`);
      await git(upstream, ["add", "."]);
      await git(upstream, ["commit", "--quiet", "-m", version]);
      const sha = await git(upstream, ["rev-parse", "HEAD"]);
      await git(upstream, ["tag", `@assistant-ui/generative-ui@${version}`]);
      return sha;
    };
    const oldRevision = await writeRelease("0.0.21", "red");
    const nextRevision = await writeRelease("0.0.22", "blue");
    await createReportFixture(root);
    const targetPath = path.join(root, "assistant-ui-upgrade-target.json");
    const target = JSON.parse(await readFile(targetPath, "utf8"));
    target.packages["@assistant-ui/generative-ui"] = "0.0.21";
    target.generativeUiReleaseRevision = oldRevision;
    target.generativeUiPresentationRevision = oldRevision;
    await writeFile(targetPath, `${JSON.stringify(target, null, 2)}\n`);
    await writeFixtureFile(root, "packages/renderer/package.json", JSON.stringify({
      dependencies: { "@assistant-ui/generative-ui": "0.0.21" },
    }, null, 2));
    await writeFixtureFile(root, "packages/creator/package.json", JSON.stringify({
      optionalDependencies: { "@assistant-ui/generative-ui": "0.0.21" },
      peerDependencies: { "@assistant-ui/generative-ui": "^0.0.21" },
      devDependencies: { "@assistant-ui/generative-ui": "0.0.21" },
    }, null, 2));
    await writeFixtureFile(root, "packages/plugins/resources/registry/items/integration/generative-ui/item.json", JSON.stringify({
      files: [], upstream: { revision: oldRevision },
    }, null, 2));
    await writeFixtureFile(root, "packages/plugins/resources/registry/registry.json", JSON.stringify({ items: [
      { id: "integration/generative-ui", path: "items/integration/generative-ui/item.json" },
    ] }, null, 2));
    await writeFixtureFile(root, "packages/plugins/resources/registry/items/integration/a2ui/item.json", JSON.stringify({
      upstream: { revision: oldRevision },
    }, null, 2));
    await writeFixtureFile(root, "pnpm-workspace.yaml", "minimumReleaseAgeExclude:\n  - '@assistant-ui/generative-ui@0.0.21'\n");
    await writeFixtureFile(root, "packages/plugins/source-layout.json", JSON.stringify({ schemaVersion: 1, files: [] }));
    await mkdir(path.join(root, "packages/plugins/src/internal/adapters-generated/assistant-ui"), { recursive: true });
    await syncGenerativeUi({ root, repo: upstream, revision: oldRevision });
    const integrationItemPath = path.join(root, "packages/plugins/resources/registry/items/integration/generative-ui/item.json");
    const initialIntegration = JSON.parse(await readFile(integrationItemPath, "utf8"));
    await writeFile(integrationItemPath, `${JSON.stringify(initialIntegration, null, 2)}\n`);
    const provenancePath = path.join(root, "packages/plugins/src/internal/vendor-generated/assistant-ui/generative-ui/UPSTREAM.json");
    const before = JSON.parse(await readFile(provenancePath, "utf8"));
    await git(root, ["add", "."]);
    await git(root, ["commit", "--quiet", "-m", "Generative UI 0.0.21 baseline"]);
    const baseGitSha = await git(root, ["rev-parse", "HEAD"]);

    const commands = [];
    await updateAssistantUi({
      repoRoot: root,
      args: ["--repo", upstream],
      remoteRevisionResolver: async () => "b".repeat(40),
      generativeUiRevisionResolver: async ({ version }) => {
        expect(version).toBe("0.0.22");
        return nextRevision;
      },
      sourceCacheEnsurer: async () => {},
      latestVersionResolver: async (_root, name) => name === "@assistant-ui/generative-ui" ? "0.0.22" : target.packages[name],
      peerVersionsResolver: async () => ["0.52.0", "0.52.1", "0.53.0"],
      packageArtifactResolver: async (_root, name, version) => packageArtifactFixture(name, version),
      langGraphSourceResolver: async () => langGraphSourceFixture(),
      compatibilityChecker: async () => agUiCompatibilityFixture(),
      langGraphInstalledCompatibilityChecker: async () => ({ compatible: true, status: "PASS" }),
      langGraphSourceCompatibilityChecker: async () => ({ compatible: true, status: "PASS" }),
      langGraphPackageCompatibilityChecker: async () => ({ compatible: true, status: "PASS" }),
      lockfileChecker: async () => ({ passed: true, resolvedAgUiClientVersions: ["0.0.59"] }),
      commandRunner: async (file, args) => {
        commands.push({ file, args });
        if (args.includes("sync:generative-ui-upstream")) {
          expect(args).toContain(nextRevision);
          await syncGenerativeUi({ root, repo: upstream, revision: nextRevision });
        }
        if (file === process.execPath) await generateReport({ repoRoot: root, args: ["--base-git-sha", args.at(-1)] });
        return { stdout: "", stderr: "" };
      },
    });

    const upgradedTarget = JSON.parse(await readFile(targetPath, "utf8"));
    const after = JSON.parse(await readFile(provenancePath, "utf8"));
    const report = JSON.parse(await readFile(path.join(root, "assistant-ui-upgrade-report.json"), "utf8"));
    expect(upgradedTarget.packages["@assistant-ui/generative-ui"]).toBe("0.0.22");
    expect(upgradedTarget.generativeUiReleaseRevision).toBe(nextRevision);
    expect(upgradedTarget).not.toHaveProperty("packageRevisions");
    expect(await packageManifestMismatches(root, upgradedTarget.packages)).toEqual([]);
    expect(await readFile(path.join(root, "packages/creator/package.json"), "utf8")).toContain('"@assistant-ui/generative-ui": "^0.0.22"');
    expect(await checkGenerativeUiResource({ repoRoot: root, target: upgradedTarget })).toEqual([]);
    expect(await checkGenerativeUiResource({ repoRoot: root, target: upgradedTarget, baseGitSha })).toEqual([]);
    expect(JSON.parse(await readFile(integrationItemPath, "utf8"))).not.toHaveProperty("version");
    expect(after.revision).toBe(oldRevision);
    expect(upgradedTarget.generativeUiPresentationRevision).toBe(oldRevision);
    expect(after.packages["@assistant-ui/generative-ui"]).toBe("0.0.22");
    expect(after.files[0].installedSha256).toBe(before.files[0].installedSha256);
    expect(report.sourceRegistryAssistantUiFilesChanged).not.toContain("packages/plugins/resources/registry/items/integration/generative-ui/item.json");
    expect(commands.some(({ args }) => args.includes("sync:generative-ui-upstream"))).toBe(true);
    expect(await readFile(path.join(root, "assistant-ui-upgrade-impact.md"), "utf8")).toContain("## Source Registry assistant-ui Resources");
    expect(await readFile(path.join(root, "assistant-ui-upgrade-impact.md"), "utf8")).toContain("High");
    const a2ui = JSON.parse(await readFile(path.join(root, "packages/plugins/resources/registry/items/integration/a2ui/item.json"), "utf8"));
    expect(a2ui).not.toHaveProperty("version");
    expect(a2ui.upstream.revision).toBe(oldRevision);

    const itemBeforeRepeat = await readFile(integrationItemPath, "utf8");
    await syncGenerativeUi({ root, repo: upstream, revision: nextRevision });
    expect(await readFile(integrationItemPath, "utf8")).toBe(itemBeforeRepeat);

    const staleIntegration = JSON.parse(await readFile(integrationItemPath, "utf8"));
    staleIntegration.upstream.revision = nextRevision;
    await writeFile(integrationItemPath, JSON.stringify(staleIntegration));
    expect(await checkGenerativeUiResource({ repoRoot: root, target: upgradedTarget }))
      .toContain(`integration/generative-ui/item.json upstream.revision is ${nextRevision}; expected ${oldRevision}`);
    await writeFile(integrationItemPath, itemBeforeRepeat);

    const staleVersion = JSON.parse(await readFile(integrationItemPath, "utf8"));
    staleVersion.version = "0.2.0";
    await writeFile(integrationItemPath, `${JSON.stringify(staleVersion, null, 2)}\n`);
    expect(await checkGenerativeUiResource({ repoRoot: root, target: upgradedTarget, baseGitSha }))
      .toContain("integration/generative-ui/item.json must not declare a Source Item version");
    await writeFile(integrationItemPath, itemBeforeRepeat);

    const staleItemPath = path.join(root, "packages/plugins/resources/registry/items/integration/generative-ui/item.json");
    const staleItem = JSON.parse(await readFile(staleItemPath, "utf8"));
    staleItem.packages = { "@assistant-ui/generative-ui": "0.0.21" };
    await writeFile(staleItemPath, `${JSON.stringify(staleItem, null, 2)}\n`);
    expect(await checkGenerativeUiResource({ repoRoot: root, target: upgradedTarget }))
      .toContain("integration/generative-ui must use the package facade instead of depending directly on upstream");
  }, 120_000); // Creates and upgrades two real Git source fixtures.
});

it.each(["React incompatibility", "split Lexical family"])("fails before workspace mutation on %s", async failure => {
  const root = await createGitFixture();
  await createReportFixture(root);
  const target = JSON.parse(await readFile(path.join(root, "assistant-ui-upgrade-target.json"), "utf8"));
  const commandCalls = [];
  await expect(updateAssistantUi({
    repoRoot: root,
    remoteRevisionResolver: async () => "b".repeat(40),
    sourceCacheEnsurer: async () => {},
    latestVersionResolver: async (_root, name) => name === "@assistant-ui/react-lexical" ? "0.3.0" : target.packages[name],
    packageArtifactResolver: async (_root, name, version) => {
      const artifact = packageArtifactFixture(name, version);
      if (name === "@assistant-ui/react-lexical" && failure === "React incompatibility") artifact.manifest.peerDependencies["@assistant-ui/react"] = "^0.16.0";
      return artifact;
    },
    peerVersionsResolver: async (_root, name) => [failure === "split Lexical family" && name === "lexical" ? "0.52.2" : "0.52.1"],
    compatibilityChecker: async () => ({ compatible: true }),
    langGraphInstalledCompatibilityChecker: async () => ({ compatible: true }),
    commandRunner: async (...args) => commandCalls.push(args),
  })).rejects.toThrow(failure === "React incompatibility" ? "requires @assistant-ui/react" : "one supported Lexical release family");
  expect(commandCalls).toEqual([]);
  expect(await git(root, ["status", "--porcelain=v1"])).toBe("");
});
