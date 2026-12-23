import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { acquireInstallationLock, listBusinessPlugins } from "@za38.03/agent-ui-creator/project/dev";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { choosePackage } from "../src/scaffold/plugin-definition.js";
import { enUS } from "../src/ui/i18n/en-US.js";

vi.mock("@za38.03/agent-ui-creator/project/dev", async importOriginal => ({
  ...await importOriginal<typeof import("@za38.03/agent-ui-creator/project/dev")>(), listBusinessPlugins: vi.fn(),
}));
const messages = enUS.scaffold;
const plugin = (pluginId: string, name = pluginId, status = "enabled") => ({ pluginId, name, status, version: "1.0.0" });
const trigger = plugin("expert-trigger", "Trigger");
const card = plugin("expert-card", "Card");
let root: string;
let file: string;
let log: string;
let defaults: Map<string, string | undefined>;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "za38 发布 "));
  file = path.join(root, ".za38/packaging/demo.expert.json");
  log = "";
  vi.spyOn(process.stdout, "write").mockImplementation(value => { log += String(value); return true; });
  vi.mocked(listBusinessPlugins).mockResolvedValue([trigger, card]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

async function choose(answers: string[]) {
  defaults = new Map();
  return choosePackage(root, async () => root, async (question, initial) => {
    defaults.set(question, initial);
    return answers.shift() || initial || "";
  }, messages);
}

async function firstRelease() {
  const selected = await choose(["1", "1,2", "2", "demo.expert", "Experts", "1.0.0", "Team"]);
  await selected.save(new Map());
  log = "";
}

it("rechecks the original definition after a competing workspace writer finishes", async () => {
  await firstRelease();
  const next = await choose(["1"]);
  next.value.version = "1.0.1";
  const release = await acquireInstallationLock(root, "workspace");
  const result = Promise.allSettled([next.save(new Map())]);
  const competing = JSON.stringify({ ...next.value, version: "1.0.2" });
  try {
    await vi.waitFor(async () => {
      const tickets = await readdir(path.join(root, ".za38/local/locks"));
      expect(tickets.filter(name => name.endsWith(".json"))).toHaveLength(2);
    });
    await writeFile(file, competing);
  } finally { await release(); }
  expect(await result).toMatchObject([{ status: "rejected", reason: { message: "BUSINESS_PLUGIN_DEFINITION_INVALID" } }]);
  expect(await readFile(file, "utf8")).toBe(competing);
});

it("matches saved choices by ID after sorting and leaves new candidates unselected", async () => {
  await firstRelease();
  vi.mocked(listBusinessPlugins).mockResolvedValue([card, plugin("fund-query"), trigger, plugin("expert-recommend")]);
  const result = await choose(["1"]);
  expect(defaults.get(messages.pluginChoose)).toBe("3,1");
  expect(defaults.get(messages.pluginOptional)).toBe("2");
  expect(result.value.frontend?.plugins.map(item => item.id)).toEqual(["expert-trigger", "expert-card"]);
  expect(log).toMatch(/fund-query.*Not selected/u);
  expect(log).toMatch(/expert-recommend.*Not selected/u);
  expect(log).toContain("demo.expert");
  expect(log).toContain("1.0.0");
});

it.each([
  ["missing", [trigger, plugin("new-card")]],
  ["duplicate", [trigger, card, card]],
  ["renamed", [trigger, plugin("expert-card", "Changed")]],
  ["unplaced", [trigger, plugin("expert-card", "Card", "unplaced")]],
] as const)("requires an explicit selection after a %s item", async (_, candidates) => {
  await firstRelease();
  const before = await readFile(file);
  vi.mocked(listBusinessPlugins).mockResolvedValue([...candidates]);
  const result = await choose(["1", "", "1"]);
  expect(defaults.get(messages.pluginChoose)).toBeUndefined();
  expect(log).toContain(messages.pluginReselect);
  expect(log).toContain("expert-card");
  expect(result.value.frontend?.plugins.map(item => item.id)).toEqual(["expert-trigger"]);
  expect(await readFile(file)).toEqual(before);
});

it("does not transfer a vanished Agent's name or dependencies to the only remaining source", async () => {
  await mkdir(path.dirname(file), { recursive: true });
  await mkdir(path.join(root, "backend/other/tool"), { recursive: true });
  await writeFile(file, JSON.stringify({ id: "demo.expert", name: "Experts", version: "1.0.0",
    publisher: { id: "demo", name: "Team" }, backend: { project: "backend", source: "old", name: "crm", dependencies: ["requests"] } }));
  const result = await choose(["1", "", "", "", "1"]);
  expect(log).toContain("old");
  expect(defaults.get(messages.pluginBackendSource)).toBeUndefined();
  expect(result.value.backend).toMatchObject({ source: "other", name: "other", dependencies: [] });
});

it("keeps direct Python download URLs out of shared defaults", async () => {
  await mkdir(path.join(root, "crm/tool"), { recursive: true });
  const result = await choose(["2", "2", ".", "1", "", "", "sdk @ https://token@example.test/sdk", "requests>=2", "",
    "demo.expert", "Expert", "1.0.0", "Team"]);
  await result.save(new Map());
  const saved = await readFile(file, "utf8");
  expect(saved).toContain("requests>=2");
  expect(saved).not.toContain("token");
});
