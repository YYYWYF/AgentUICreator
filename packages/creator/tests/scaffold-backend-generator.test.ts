import { describe, expect, it, vi } from "vitest";
import type { PythonInstallation } from "../src/scaffold/python-environment.js";
import { createBackendGenerateAdapter } from "../src/scaffold/backend-generator.js";

const python: PythonInstallation = { command: "python", args: [], version: [3, 11, 9], executable: "/fake/python" };

describe("createBackendGenerateAdapter", () => {
  it("generates the backend into the reserved project root and returns the Agent route", async () => {
    const generate = vi.fn(async () => {});
    const adapter = createBackendGenerateAdapter(python, { specPath: "/specs/agent.yaml", agent: "demo_agent" }, "http://127.0.0.1:9000", generate);

    await expect(adapter.create("/project/backend")).resolves.toEqual({ endpoint: "/demo_agent/chat-agui", origin: "http://127.0.0.1:9000" });
    expect(generate).toHaveBeenCalledWith(python, "/specs/agent.yaml", "/project/backend");
  });

  it("defaults the origin to the local backend port", async () => {
    const adapter = createBackendGenerateAdapter(python, { specPath: "/specs/agent.yaml", agent: "solo" }, undefined, async () => {});
    await expect(adapter.create("/project/backend")).resolves.toEqual({ endpoint: "/solo/chat-agui", origin: "http://127.0.0.1:8080" });
  });

  it("passes the plaintext-secret opt-in to the backend generator", async () => {
    const generate = vi.fn(async () => {});
    const adapter = createBackendGenerateAdapter(python, { specPath: "/specs/agent.yaml", agent: "solo", allowPlaintextSecrets: true }, undefined, generate);

    await adapter.create("/project/backend");
    expect(generate).toHaveBeenCalledWith(python, "/specs/agent.yaml", "/project/backend", { allowPlaintextSecrets: true });
  });
});
