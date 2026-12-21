// @vitest-environment node
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { TRANSACTION_JOURNAL_PATH } from "../src/project/app-ui-transaction";
import { planBusinessPluginInstall } from "../src/project/business-plugin";
import * as commands from "../src/project/plugin-commands";

afterEach(() => { vi.restoreAllMocks(); });

it.each(["edited", "pending"] as const)("preserves %s files when installation cannot safely roll back", async scenario => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 rollback 工程 "));
  try {
    const sourceRoot = "界面 src";
    const directory = path.join(root, sourceRoot, "plugins/test-action");
    const entry = path.join(directory, "definition.ts");
    const journal = path.join(root, TRANSACTION_JOURNAL_PATH);
    await mkdir(path.join(root, ".agent-ui"));
    await writeFile(path.join(root, ".agent-ui/project.json"), JSON.stringify({ sourceRoot, mode: "assistant" }));
    await mkdir(path.dirname(directory), { recursive: true });
    await writeFile(path.join(root, sourceRoot, "app-ui.json"), JSON.stringify({
      root: { type: "slot", plugins: [{ pluginId: "composer" }] },
    }));
    const placement = { type: "plugin_slot", parentPluginId: "composer", slot: "leadingActions" } as const;
    const manifest = {
      id: "test-action", name: "Action", description: "Action", version: "1.0.0",
      capabilities: ["conversation-composer-leading-action"],
      authoring: { intents: ["test"], defaultPlacement: placement },
    };
    const plan = await planBusinessPluginInstall(root, {
      pluginId: manifest.id, placement, files: new Map([
        ["manifest.json", Buffer.from(JSON.stringify(manifest))],
        ["definition.ts", Buffer.from("initial")],
      ]),
    });
    vi.spyOn(commands, "placeProjectPlugin").mockImplementationOnce(async () => {
      if (scenario === "edited") {
        await writeFile(entry, "local edit");
        await writeFile(path.join(directory, "local.txt"), "keep");
      } else {
        await mkdir(path.dirname(journal), { recursive: true });
        await writeFile(journal, "pending");
      }
      throw new Error("placement failed");
    });
    await expect(plan.apply()).rejects.toThrow("BUSINESS_PLUGIN_CLEANUP_INCOMPLETE");
    if (scenario === "edited") {
      expect(await readFile(entry, "utf8")).toBe("local edit");
      expect(await readFile(path.join(directory, "local.txt"), "utf8")).toBe("keep");
    } else {
      expect(await readFile(entry, "utf8")).toBe("initial");
      expect(existsSync(path.join(directory, "manifest.json"))).toBe(true);
      expect(await readFile(journal, "utf8")).toBe("pending");
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
