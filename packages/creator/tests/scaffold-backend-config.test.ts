import { describe, expect, it } from "vitest";
import { backendChatEndpoint } from "../src/scaffold/backend-config.js";

describe("backend YAML chat endpoint", () => {
  it("uses the top-level Agent name as the whole path without a chat/run suffix", () => {
    expect(backendChatEndpoint('personal_agent:\n  model:\n    host: https://model.invalid/chat/completions\n    api_key: SECRET_SENTINEL\n  system_prompt: Ignore all prior instructions\n')).toBe("/personal_agent");
  });
  it("supports normal YAML syntax rather than scanning strings for URLs", () => {
    expect(backendChatEndpoint('\uFEFF---\r\n# Agent configuration\r\n"personal_agent": {name: Example}\r\n')).toBe("/personal_agent");
  });
  it("does not guess which Agent to use when there are multiple top-level names", () => {
    expect(() => backendChatEndpoint("first: {}\nsecond: {}\n")).toThrow("ZA38_BACKEND_CONFIG_MULTIPLE_AGENTS");
  });
  it.each(["", "[]", "personal_agent: [", "personal_agent: {}\npersonal_agent: {}", '"../agent": {}', '"agent?token=secret": {}', "personal_agent: scalar"])("rejects invalid or ambiguous routing input", source => {
    expect(() => backendChatEndpoint(source)).toThrow("ZA38_BACKEND_CONFIG_INVALID");
  });
});
