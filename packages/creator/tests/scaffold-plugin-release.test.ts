import { expect, it } from "vitest";
import { enUS } from "../src/ui/i18n/en-US.js";
import { releasePreview, releaseSnapshot } from "../src/scaffold/plugin-release.js";
import type { Definition } from "../src/scaffold/plugin-definition.js";

const base: Definition = { id: "team.expert", name: "Experts", version: "1.0.0", publisher: { id: "team", name: "Team" } };
const before = {
  ...base, backend: { project: "backend", source: "personal_agent" },
  frontend: { project: "." as const, plugins: [{ id: "trigger", required: true }, { id: "card", required: false }] },
};
const manifest = { schema_version: 1 as const, name: "crm", version: "0.1.0", assets: ["tool"] };
const messages = enUS.scaffold;

it("compares roles, dependency owners, Agent source, manifest and env requirements without exposing values", () => {
  const previous = { ...before, lastExport: releaseSnapshot([{ name: "icons", range: "^1", plugins: ["trigger"] }], {
    ...manifest, dependencies: ["requests>=2"], env: [{ name: "CRM_KEY", required: false }],
  }) };
  const current = {
    ...base, version: "1.0.1", backend: { project: "backend", source: "next_agent" },
    frontend: { project: "." as const, plugins: [{ id: "card", required: true }, { id: "expert-recommend", required: false }] },
    lastExport: releaseSnapshot([{ name: "icons", range: "^2", plugins: ["card"] }], {
      ...manifest, version: "0.2.0", dependencies: ["requests>=3", "custom @ https://secret@example.org/lib"],
      env: [{ name: "CRM_KEY", required: true }],
    }),
  };
  const preview = releasePreview(previous, current, messages).join("\n");
  for (const value of ["1.0.0 → 1.0.1", "0.1.0 → 0.2.0", "backend/personal_agent", "backend/next_agent",
    "requests>=2", "requests>=3", "CRM_KEY", "icons@^1", "icons@^2", "expert-recommend"]) expect(preview).toContain(value);
  expect(preview).toMatch(/card.*Optional.*→.*Required/u);
  expect(preview).toMatch(/trigger.*Removed/u);
  expect(preview + JSON.stringify(current.lastExport)).not.toContain("secret");
});

it("distinguishes unknown history and opaque ZIPs from known empty requirements", () => {
  const current = { ...base, backend: { archive: "old.zip" }, lastExport: releaseSnapshot([]) };
  const preview = releasePreview(before, current, messages).join("\n");
  expect(preview).toContain("old.zip");
  expect(preview).toContain("inspect");
  expect(preview).toContain("Unknown");
  expect(preview).not.toContain("0.1.0");
});
