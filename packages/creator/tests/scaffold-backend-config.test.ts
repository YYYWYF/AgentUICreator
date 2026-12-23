import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BackendConfigError,
  backendAgentNames,
  backendChatEndpoint,
  chatEndpointForAgent,
  readBackendAgentNames,
  readBackendChatEndpoint,
  selectBackendAgent,
} from "../src/scaffold/backend-config.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

function errorCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof BackendConfigError ? error.code : undefined;
  }
  return undefined;
}

describe("backendChatEndpoint", () => {
  it("derives the chat route from the sole top-level Agent name", () => {
    expect(backendChatEndpoint("personal_agent:\n  name: Example\n")).toBe("/personal_agent/chat-agui");
  });

  it("ignores nested model hosts, prompts, and credentials", () => {
    const source = [
      "assistant:",
      "  name: Example",
      "  model:",
      "    base_url: https://example.invalid/v1",
      "    api_key: secret",
      "  prompt: hello",
      "",
    ].join("\n");
    expect(backendChatEndpoint(source)).toBe("/assistant/chat-agui");
  });

  it("supports normal YAML syntax rather than scanning strings for URLs", () => {
    expect(backendChatEndpoint('\uFEFF---\r\n# Agent configuration\r\n"personal_agent": {name: Example}\r\n')).toBe("/personal_agent/chat-agui");
  });
  it.each(["", "[]", "personal_agent: [", "personal_agent: {}\npersonal_agent: {}", '"../agent": {}', '"agent?token=secret": {}', "personal_agent: scalar"])("rejects invalid or ambiguous routing input", source => {
    expect(() => backendChatEndpoint(source)).toThrow("ZA38_BACKEND_CONFIG_INVALID");
  });

  it("rejects multiple top-level Agents instead of guessing", () => {
    expect(errorCode(() => backendChatEndpoint("a:\n  name: A\nb:\n  name: B\n"))).toBe("ZA38_BACKEND_CONFIG_MULTIPLE_AGENTS");
  });

  it("rejects invalid documents", () => {
    expect(errorCode(() => backendChatEndpoint(""))).toBe("ZA38_BACKEND_CONFIG_INVALID");
    expect(errorCode(() => backendChatEndpoint("- a\n- b\n"))).toBe("ZA38_BACKEND_CONFIG_INVALID");
    expect(errorCode(() => backendChatEndpoint("agent: text\n"))).toBe("ZA38_BACKEND_CONFIG_INVALID");
  });

  it("rejects names that cannot be a route segment", () => {
    for (const name of [" agent", "agent ", ".", "..", "a/b", "a\\b", "a b", "a?b", "a\nb"]) {
      expect(errorCode(() => backendChatEndpoint(`${JSON.stringify(name)}:\n  name: X\n`))).toBe("ZA38_BACKEND_CONFIG_INVALID");
    }
  });

  it("reports unreadable files separately", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "za38-backend-config-"));
    temporaryDirectories.push(directory);
    await expect(readBackendChatEndpoint(path.join(directory, "missing.yaml"))).rejects.toMatchObject({ code: "ZA38_BACKEND_CONFIG_READ_FAILED" });
    const file = path.join(directory, "agent.yaml");
    await writeFile(file, "agent:\n  name: X\n", "utf8");
    await expect(readBackendChatEndpoint(file)).resolves.toBe("/agent/chat-agui");
  });
});

describe("backendAgentNames", () => {
  it("lists top-level Agents in document order", () => {
    expect(backendAgentNames("first:\n  name: A\nsecond:\n  name: B\n")).toEqual(["first", "second"]);
  });

  it("rejects documents without a valid top-level Agent", () => {
    expect(errorCode(() => backendAgentNames(""))).toBe("ZA38_BACKEND_SPEC_INVALID");
    expect(errorCode(() => backendAgentNames("agent: text\n"))).toBe("ZA38_BACKEND_SPEC_INVALID");
    expect(errorCode(() => backendAgentNames("a/b:\n  name: X\n"))).toBe("ZA38_BACKEND_SPEC_INVALID");
  });

  it("reports unreadable spec files", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "za38-backend-spec-"));
    temporaryDirectories.push(directory);
    await expect(readBackendAgentNames(path.join(directory, "missing.yaml"))).rejects.toMatchObject({ code: "ZA38_BACKEND_SPEC_READ_FAILED" });
    const file = path.join(directory, "spec.yaml");
    await writeFile(file, "solo:\n  name: X\n", "utf8");
    await expect(readBackendAgentNames(file)).resolves.toEqual(["solo"]);
  });
});

describe("selectBackendAgent", () => {
  it("selects the sole Agent without an explicit name", () => {
    expect(selectBackendAgent(["solo"], undefined)).toBe("solo");
  });

  it("requires an explicit Agent when several are configured", () => {
    expect(errorCode(() => selectBackendAgent(["a", "b"], undefined))).toBe("ZA38_BACKEND_AGENT_REQUIRED");
    try {
      selectBackendAgent(["a", "b"], undefined);
    } catch (error) {
      expect(error).toMatchObject({ details: { agents: ["a", "b"] } });
    }
  });

  it("accepts an explicit Agent and rejects unknown names", () => {
    expect(selectBackendAgent(["a", "b"], "b")).toBe("b");
    expect(errorCode(() => selectBackendAgent(["a", "b"], "c"))).toBe("ZA38_BACKEND_AGENT_NOT_FOUND");
  });

  it("builds the prefixed chat route", () => {
    expect(chatEndpointForAgent("demo_agent")).toBe("/demo_agent/chat-agui");
  });
});
