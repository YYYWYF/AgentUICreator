import { expect, test } from "vitest";
import {
  extractManagedVersionDirName,
  harnessAgentNpmPackageName,
  resolveAcpCommand,
} from "../src/agent/acp/discovery.js";
import { satisfiesVersionRange } from "../src/agent/acp/semverRange.js";
import { resolveCreatorRuntimeEngine } from "../src/creatorRuntimeConfig.js";

test("defaults to acp, allows builtin fallback, and reports invalid engine choices", () => {
  expect(resolveCreatorRuntimeEngine({ environment: {} })).toBe("acp");
  expect(resolveCreatorRuntimeEngine({ environment: { CREATOR_RUNTIME_ENGINE: " builtin " } })).toBe("builtin");
  expect(resolveCreatorRuntimeEngine({ environment: { CREATOR_RUNTIME_ENGINE: " acp " } })).toBe("acp");
  expect(() => resolveCreatorRuntimeEngine({ environment: { CREATOR_RUNTIME_ENGINE: "other" } })).toThrow("CREATOR_RUNTIME_ENGINE_INVALID");
});

test("preserves Windows executable paths and bridges Creator model config to HARNESS_* without leaking CREATOR_MODEL_*", () => {
  const executable = "C:\\Agent Kits\\Harness\\harness-agent.exe";
  const result = resolveAcpCommand({
    CREATOR_ACP_EXECUTABLE: executable,
    CREATOR_ACP_ARGS_JSON: '["acp", "with space"]',
    CREATOR_MODEL_BASE_URL: "https://intranet.example/v1",
    CREATOR_MODEL_NAME: "internal-qwen",
    CREATOR_MODEL_API_KEY: "creator-secret",
    CREATOR_MODEL_TIMEOUT_SECONDS: "90",
    CREATOR_MODEL_MAX_RETRIES: "3",
  }, {
    platform: "win32",
    environment: { Path: "C:\\Agent Kits", creator_model_api_key: "old-secret", harness_model: "old-model" },
    fileExists: candidate => candidate === executable,
  });
  expect(result).toEqual({
    available: true,
    source: "env",
    command: {
      executable,
      args: ["acp", "with space"],
      env: {
        Path: "C:\\Agent Kits",
        HARNESS_BASE_URL: "https://intranet.example/v1",
        HARNESS_MODEL: "internal-qwen",
        HARNESS_API_KEY: "creator-secret",
        HARNESS_API_KEY_ENV: "HARNESS_API_KEY",
        HARNESS_TIMEOUT_SECONDS: "90",
        HARNESS_MAX_RETRIES: "3",
      },
    },
  });
  expect(resolveAcpCommand({ CREATOR_ACP_EXECUTABLE: "C:\\bad.cmd" }, {
    platform: "win32", fileExists: () => true,
  })).toMatchObject({ code: "CREATOR_ACP_CONFIGURATION_INVALID" });
});

test("keeps partial Creator model fixtures safe and falls back to explicit HARNESS_* env", () => {
  const executable = "/opt/bin/harness-agent";
  const partial = resolveAcpCommand({
    CREATOR_ACP_EXECUTABLE: executable,
    CREATOR_MODEL_API_KEY: "fixture-only",
    CREATOR_MODEL_MAX_RETRIES: "ignored-in-acp",
  }, {
    platform: "linux",
    environment: { PATH: "/usr/bin" },
    fileExists: candidate => candidate === executable,
  });
  expect(partial).toEqual({
    available: true,
    source: "env",
    command: {
      executable,
      args: ["acp"],
      env: { PATH: "/usr/bin", HARNESS_API_KEY: "fixture-only" },
    },
  });

  const fallback = resolveAcpCommand({ CREATOR_ACP_EXECUTABLE: executable }, {
    platform: "linux",
    environment: { HARNESS_BASE_URL: "https://harness.example/v1", HARNESS_MODEL: "harness-model" },
    fileExists: candidate => candidate === executable,
  });
  expect(fallback).toMatchObject({
    available: true,
    command: { env: { HARNESS_BASE_URL: "https://harness.example/v1", HARNESS_MODEL: "harness-model" } },
  });
});

test("discovers Windows x64 platform npm package before bundled/venv/PATH with isolated no-bytecode Python flags", () => {
  expect(harnessAgentNpmPackageName("win32", "x64")).toBe("@za38.03/harness-agent-win32-x64");
  const pkgRoot = "D:\\workspace\\node_modules\\@za38.03\\harness-agent-win32-x64";
  const result = resolveAcpCommand({
    CREATOR_MODEL_BASE_URL: "https://intranet.example/v1",
    CREATOR_MODEL_API_KEY: "secret-key",
  }, {
    platform: "win32",
    arch: "x64",
    environment: { LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local", PATH: "C:\\bin" },
    resolvePackageDir: name => name === "@za38.03/harness-agent-win32-x64" ? pkgRoot : undefined,
    fileExists: file => [
      `${pkgRoot}\\bundle-manifest.json`,
      `${pkgRoot}\\python\\python.exe`,
      "C:\\bin\\harness-agent.exe",
    ].includes(file),
  });
  expect(result).toEqual({
    available: true,
    source: "npm",
    command: {
      executable: `${pkgRoot}\\python\\python.exe`,
      args: ["-I", "-B", "-X", "utf8", "-m", "harness_agent", "acp"],
      env: {
        LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local",
        PATH: "C:\\bin",
        HARNESS_BASE_URL: "https://intranet.example/v1",
        HARNESS_MODEL: "mimo-v2.5-pro",
        HARNESS_API_KEY: "secret-key",
        HARNESS_API_KEY_ENV: "HARNESS_API_KEY",
        PYTHONNOUSERSITE: "1",
        PYTHONUTF8: "1",
        PYTHONDONTWRITEBYTECODE: "1",
      },
    },
  });
});

test("finds virtual environments before PATH and reports missing Harness", () => {
  const options = { platform: "linux" as const, arch: "x64", home: "/home/example",
    resolvePackageDir: () => undefined,
    environment: { VIRTUAL_ENV: "/venv", PATH: "/opt/bin" }, fileExists: (file: string) => ["/venv/bin/harness-agent", "/opt/bin/harness-agent"].includes(file) };
  expect(resolveAcpCommand({}, options)).toMatchObject({ source: "venv", command: { executable: "/venv/bin/harness-agent" } });
  expect(resolveAcpCommand({}, { ...options, fileExists: () => false })).toMatchObject({ code: "CREATOR_ACP_AGENT_NOT_FOUND" });
});

test("discovers a bundled POSIX Agent with versioned site-packages and no manifest", () => {
  const root = "/opt/Harness Workbench/agent";
  const result = resolveAcpCommand({ HARNESS_BUNDLED_AGENT_DIR: root }, {
    platform: "linux", arch: "x64", environment: {}, home: "/home/fixture",
    resolvePackageDir: () => undefined,
    directoryEntries: directory => directory === root + "/python/lib" ? ["python3.12"] : [],
    fileExists: file => [root + "/python/lib/python3.12/site-packages/harness_agent/__main__.py", root + "/python/bin/python3"].includes(file),
  });
  expect(result).toMatchObject({
    available: true,
    source: "bundled",
    command: {
      executable: root + "/python/bin/python3",
      args: ["-I", "-B", "-X", "utf8", "-m", "harness_agent", "acp"],
      env: { PYTHONNOUSERSITE: "1", PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" },
    },
  });
});

test("honors HARNESS_AGENT_DIR before HARNESS_BUNDLED_AGENT_DIR for fetched bundles", () => {
  const fetched = "D:\\kernels\\fetched-agent";
  const legacy = "D:\\kernels\\legacy-agent";
  const result = resolveAcpCommand({}, {
    platform: "win32",
    arch: "x64",
    environment: { HARNESS_AGENT_DIR: fetched, HARNESS_BUNDLED_AGENT_DIR: legacy },
    home: "C:\\Users\\fixture",
    resolvePackageDir: () => undefined,
    fileExists: file => [
      `${fetched}\\bundle-manifest.json`,
      `${fetched}\\python\\python.exe`,
      `${legacy}\\bundle-manifest.json`,
      `${legacy}\\python\\python.exe`,
    ].includes(file),
  });
  expect(result).toMatchObject({
    available: true,
    source: "bundled",
    command: {
      executable: `${fetched}\\python\\python.exe`,
      args: ["-I", "-B", "-X", "utf8", "-m", "harness_agent", "acp"],
    },
  });
});

test("resolves Windows versioned cache via current.json, falls back to highest compatible versions/*, and supports legacy agent/", () => {
  const localAppData = "C:\\Users\\dev\\AppData\\Local";
  const baseDir = `${localAppData}\\HarnessWorkbench`;
  const v021 = `${baseDir}\\versions\\0.2.1-11111111`;
  const v022 = `${baseDir}\\versions\\0.2.2-22222222`;
  const v030 = `${baseDir}\\versions\\0.3.0-33333333`;
  const legacy = `${baseDir}\\agent`;

  // 1. current.json points to compatible 0.2.1 -> uses current.json even if 0.2.2 exists.
  const fromPointer = resolveAcpCommand({}, {
    platform: "win32",
    arch: "x64",
    environment: { LOCALAPPDATA: localAppData },
    home: "C:\\Users\\dev",
    versionRange: ">=0.2.0-0 <0.3.0",
    resolvePackageDir: () => undefined,
    directoryEntries: dir => dir === `${baseDir}\\versions` ? ["0.2.1-11111111", "0.2.2-22222222", "0.3.0-33333333"] : [],
    fileExists: file => [
      `${v021}\\bundle-manifest.json`,
      `${v021}\\python\\python.exe`,
      `${v022}\\bundle-manifest.json`,
      `${v022}\\python\\python.exe`,
      `${v030}\\bundle-manifest.json`,
      `${v030}\\python\\python.exe`,
    ].includes(file),
    readTextFile: file => {
      if (file === `${baseDir}\\current.json`) {
        return JSON.stringify({ schemaVersion: 1, version: "0.2.1", sha256: "1".repeat(64), dir: "0.2.1-11111111" });
      }
      if (file === `${v021}\\bundle-manifest.json`) return JSON.stringify({ version: "0.2.1" });
      if (file === `${v022}\\bundle-manifest.json`) return JSON.stringify({ version: "0.2.2" });
      if (file === `${v030}\\bundle-manifest.json`) return JSON.stringify({ version: "0.3.0" });
      return undefined;
    },
  });
  expect(fromPointer).toMatchObject({
    available: true,
    source: "bundled",
    kernelVersion: "0.2.1",
    command: { executable: `${v021}\\python\\python.exe` },
  });

  // 2. current.json points to breaking 0.3.0 -> skips incompatible pointer and picks highest compatible 0.2.2 from versions/*.
  const fromScan = resolveAcpCommand({}, {
    platform: "win32",
    arch: "x64",
    environment: { LOCALAPPDATA: localAppData },
    home: "C:\\Users\\dev",
    versionRange: ">=0.2.0-0 <0.3.0",
    resolvePackageDir: () => undefined,
    directoryEntries: dir => dir === `${baseDir}\\versions` ? [".staging-1-1", "0.2.1-11111111", "0.2.2-22222222", "0.3.0-33333333"] : [],
    fileExists: file => [
      `${v021}\\bundle-manifest.json`,
      `${v021}\\python\\python.exe`,
      `${v022}\\bundle-manifest.json`,
      `${v022}\\python\\python.exe`,
      `${v030}\\bundle-manifest.json`,
      `${v030}\\python\\python.exe`,
    ].includes(file),
    readTextFile: file => {
      if (file === `${baseDir}\\current.json`) {
        return JSON.stringify({ schemaVersion: 1, version: "0.3.0", sha256: "3".repeat(64), dir: "0.3.0-33333333" });
      }
      if (file === `${v021}\\bundle-manifest.json`) return JSON.stringify({ version: "0.2.1" });
      if (file === `${v022}\\bundle-manifest.json`) return JSON.stringify({ version: "0.2.2" });
      if (file === `${v030}\\bundle-manifest.json`) return JSON.stringify({ version: "0.3.0" });
      return undefined;
    },
  });
  expect(fromScan).toMatchObject({
    available: true,
    source: "bundled",
    kernelVersion: "0.2.2",
    command: { executable: `${v022}\\python\\python.exe` },
  });

  // 3. No current.json or versions/* -> falls back cleanly to legacy agent/.
  const fromLegacy = resolveAcpCommand({}, {
    platform: "win32",
    arch: "x64",
    environment: { LOCALAPPDATA: localAppData },
    home: "C:\\Users\\dev",
    versionRange: ">=0.2.0-0 <0.3.0",
    resolvePackageDir: () => undefined,
    directoryEntries: () => [],
    fileExists: file => [`${legacy}\\bundle-manifest.json`, `${legacy}\\python\\python.exe`].includes(file),
    readTextFile: file => file === `${legacy}\\bundle-manifest.json` ? JSON.stringify({ version: "0.2.0" }) : undefined,
  });
  expect(fromLegacy).toMatchObject({
    available: true,
    source: "bundled",
    kernelVersion: "0.2.0",
    command: { executable: `${legacy}\\python\\python.exe` },
  });

  // 4. Version directory extraction and SemVer range helpers.
  expect(extractManagedVersionDirName(`${v021}\\python\\python.exe`, baseDir, "win32")).toBe("0.2.1-11111111");
  expect(extractManagedVersionDirName(`${legacy}\\python\\python.exe`, baseDir, "win32")).toBeUndefined();
  expect(extractManagedVersionDirName("/home/dev/.harness-workbench/versions/0.2.1-abcdef12/python/bin/python3", "/home/dev/.harness-workbench", "linux")).toBe("0.2.1-abcdef12");
  expect(satisfiesVersionRange("0.2.0-beta.1", ">=0.2.0-0 <0.3.0")).toBe(true);
  expect(satisfiesVersionRange("0.2.1-beta.1", ">=0.2.0-0 <0.3.0")).toBe(true);
  expect(satisfiesVersionRange("0.3.0-alpha.1", ">=0.2.0-0 <0.3.0")).toBe(false);
});
