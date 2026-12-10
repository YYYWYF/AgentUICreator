import { expect, test } from "vitest";
import { resolveAcpCommand } from "../src/agent/acp/discovery.js";
import { resolveCreatorRuntimeEngine } from "../src/creatorRuntimeConfig.js";

test("defaults to builtin and reports invalid engine choices", () => {
  expect(resolveCreatorRuntimeEngine({ environment: {} })).toBe("builtin");
  expect(resolveCreatorRuntimeEngine({ environment: { CREATOR_RUNTIME_ENGINE: " acp " } })).toBe("acp");
  expect(() => resolveCreatorRuntimeEngine({ environment: { CREATOR_RUNTIME_ENGINE: "other" } })).toThrow("CREATOR_RUNTIME_ENGINE_INVALID");
});

test("preserves Windows executable paths and arguments and strips Creator model env", () => {
  const executable = "C:\\Agent Kits\\Harness\\harness-agent.exe";
  const result = resolveAcpCommand({ CREATOR_ACP_EXECUTABLE: executable, CREATOR_ACP_ARGS_JSON: '["acp", "with space"]' }, {
    platform: "win32", environment: { Path: "C:\\Agent Kits", creator_model_api_key: "fixture", HARNESS_MODEL: "fixture" },
    fileExists: candidate => candidate === executable,
  });
  expect(result).toEqual({ available: true, source: "env", command: { executable, args: ["acp", "with space"],
    env: { Path: "C:\\Agent Kits", HARNESS_MODEL: "fixture" } } });
  expect(resolveAcpCommand({ CREATOR_ACP_EXECUTABLE: "C:\\bad.cmd" }, {
    platform: "win32", fileExists: () => true,
  })).toMatchObject({ code: "CREATOR_ACP_CONFIGURATION_INVALID" });
});

test("finds virtual environments before PATH and reports missing Harness", () => {
  const options = { platform: "linux" as const, home: "/home/example",
    environment: { VIRTUAL_ENV: "/venv", PATH: "/opt/bin" }, fileExists: (file: string) => ["/venv/bin/harness-agent", "/opt/bin/harness-agent"].includes(file) };
  expect(resolveAcpCommand({}, options)).toMatchObject({ source: "venv", command: { executable: "/venv/bin/harness-agent" } });
  expect(resolveAcpCommand({}, { ...options, fileExists: () => false })).toMatchObject({ code: "CREATOR_ACP_AGENT_NOT_FOUND" });
});


test("discovers a bundled POSIX Agent with versioned site-packages and no manifest", () => {
  const root = "/opt/Harness Workbench/agent";
  const result = resolveAcpCommand({ HARNESS_BUNDLED_AGENT_DIR: root }, {
    platform: "linux", environment: {}, home: "/home/fixture",
    directoryEntries: directory => directory === root + "/python/lib" ? ["python3.12"] : [],
    fileExists: file => [root + "/python/lib/python3.12/site-packages/harness_agent/__main__.py", root + "/python/bin/python3"].includes(file),
  });
  expect(result).toMatchObject({
    available: true, source: "bundled", command: { executable: root + "/python/bin/python3", args: ["-I", "-m", "harness_agent", "acp"] },
  });
});
