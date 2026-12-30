import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCreateCLI } from "../src/scaffold/create-cli.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

async function writeSpec(name: string, source: string): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "za38-create-cli-"));
  temporaryDirectories.push(directory);
  const file = path.join(directory, name);
  await writeFile(file, source, "utf8");
  return file;
}

function captureOutput(): string[] {
  const lines: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    lines.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  });
  return lines;
}

describe("za38 create CLI", () => {
  it("prints help with every supported option", async () => {
    const lines = captureOutput();
    await runCreateCLI(["--help"]);
    const help = lines.join("");
    expect(help).toContain("za38 create <目录>");
    expect(help).toContain("--auth yst-login");
    expect(help).toContain("--with-account");
    expect(help).toContain("--no-account");
    expect(help).toContain("--backend-port");
    expect(help).toContain("--no-install");
    expect(help).toContain("--allow-plaintext-secrets");
    expect(help).toContain("--python");
    expect(help).toContain("ZA38_PYTHON");
    expect(help).toContain("仅限 --backend-spec");
  });

  it("rejects invalid backend ports before any prompt", async () => {
    for (const port of ["0", "65536", "abc", "8080.5"]) {
      await expect(runCreateCLI(["--backend", "--frontend", "none", "--backend-port", port])).rejects.toThrow("--backend-port");
    }
  });

  it("rejects unsupported locales", async () => {
    await expect(runCreateCLI(["--locale", "fr-FR"])).rejects.toThrow("--locale");
  });

  it("never silently drops an empty external configuration", async () => {
    await expect(runCreateCLI(["--backend-config", "", "target", "-y"])).rejects.toThrow("--backend-config");
  });

  it("rejects an empty --python value", async () => {
    await expect(runCreateCLI(["--python", "", "target"])).rejects.toThrow("--python");
  });

  it("reports an unusable explicit interpreter without probing a fallback", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "za38-create-cli-"));
    temporaryDirectories.push(directory);
    const lines = captureOutput();
    const missing = path.join(directory, "missing python");
    await expect(runCreateCLI(["--backend", "--frontend", "none", "--python", missing, path.join(directory, "app")]))
      .rejects.toThrow("后端环境");
    const output = lines.join("");
    expect(output).toContain("指定的解释器");
    expect(output).toContain(missing);
  });

  it("honors ZA38_PYTHON when --python is absent", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "za38-create-cli-"));
    temporaryDirectories.push(directory);
    const lines = captureOutput();
    const missing = path.join(directory, "missing-python");
    const previous = process.env.ZA38_PYTHON;
    process.env.ZA38_PYTHON = missing;
    try {
      await expect(runCreateCLI(["--backend", "--frontend", "none", path.join(directory, "app")])).rejects.toThrow("后端环境");
    } finally {
      if (previous === undefined) delete process.env.ZA38_PYTHON;
      else process.env.ZA38_PYTHON = previous;
    }
    expect(lines.join("")).toContain("指定的解释器");
  });

  it("requires a backend selection for a custom port", async () => {
    await expect(runCreateCLI(["--frontend", "agent-ui", "--backend-port", "8080", "target"])).rejects.toThrow("--backend-port");
  });

  it("rejects more than one directory", async () => {
    await expect(runCreateCLI(["--frontend", "none", "a", "b"])).rejects.toThrow("一个尚不存在的新目录");
  });

  it("requires --backend-spec for --backend-agent", async () => {
    await expect(runCreateCLI(["--backend-agent", "solo", "target"])).rejects.toThrow("--backend-spec");
  });

  it("keeps --backend-spec and --backend-config mutually exclusive", async () => {
    const spec = await writeSpec("agent.yaml", "solo:\n  name: X\n");
    await expect(runCreateCLI(["--backend-spec", spec, "--backend-config", spec, "--frontend", "none", "target"]))
      .rejects.toThrow("不能同时使用");
  });

  it("rejects generating a backend together with --backend-config", async () => {
    const spec = await writeSpec("agent.yaml", "solo:\n  name: X\n");
    await expect(runCreateCLI(["--backend-config", spec, "--backend", "--frontend", "none", "target"]))
      .rejects.toThrow("--backend-spec");
  });

  it("requires --backend-spec for --allow-plaintext-secrets", async () => {
    await expect(runCreateCLI(["--allow-plaintext-secrets", "--frontend", "none", "target"]))
      .rejects.toThrow("--backend-spec");
  });

  it("requires an explicit Agent for a multi-Agent YAML", async () => {
    const spec = await writeSpec("agents.yaml", "agent_a:\n  name: A\nagent_b:\n  name: B\n");
    await expect(runCreateCLI(["--backend-spec", spec, "--frontend", "none", "target"]))
      .rejects.toThrow("--backend-agent");
  });

  it("rejects an unknown --backend-agent before touching Python", async () => {
    const spec = await writeSpec("agents.yaml", "agent_a:\n  name: A\nagent_b:\n  name: B\n");
    await expect(runCreateCLI(["--backend-spec", spec, "--backend-agent", "agent_c", "--frontend", "none", "target"]))
      .rejects.toThrow("agent_c");
  });

  it("reports an unreadable --backend-spec", async () => {
    await expect(runCreateCLI(["--backend-spec", path.join(os.tmpdir(), "za38-missing-spec.yaml"), "--frontend", "none", "target"]))
      .rejects.toThrow("无法读取 YAML");
  });
});

it("preserves a backend config, proxy origin and hooks without the account or installed dependencies", async () => {
  const spec = await writeSpec("agent.yaml", "solo: {}\n");
  const root = path.join(path.dirname(spec), "app");
  const lines = captureOutput();
  await runCreateCLI([root, "-y", "--auth", "yst-login", "--no-account", "--backend-config", spec, "--backend-port", "8123", "--no-install"]);
  const src = path.join(root, "src");
  expect(await readFile(spec, "utf8")).toBe("solo: {}\n");
  expect(JSON.parse(await readFile(path.join(src, "backend-connection.json"), "utf8"))).toEqual({
    endpoint: "/solo/chat-agui", origin: "http://127.0.0.1:8123",
  });
  const registry = await readFile(path.join(src, "agent-ui/plugins/registry.generated.ts"), "utf8");
  expect(registry).toContain("auth.session");
  expect(registry).toContain("agent-ui.thread-binding");
  expect(registry).not.toContain("auth-account");
  expect(await readFile(path.join(src, "agent-ui/services/hooks/useYstUser.ts"), "utf8")).toContain("useAuthSession");
  expect(lines.join("")).toContain("/api/auth");
});

it.each([
  ["--template", "assistant", "--auth", "yst-login"], ["--template", "embedded", "--auth", "yst-login"],
  ["--frontend", "none", "--backend", "--auth", "yst-login"], ["--with-account"],
  ["--auth", "other"], ["--auth", "yst-login", "--with-account", "--no-account"],
])("rejects invalid YST combinations before creating files (%s)", async (...args: string[]) => {
  const root = path.join(path.dirname(await writeSpec("config", "")), "target");
  await expect(runCreateCLI([root, "-y", ...args])).rejects.toThrow(/一事通|--no-account/u);
  await expect(readFile(root)).rejects.toMatchObject({ code: "ENOENT" });
});
