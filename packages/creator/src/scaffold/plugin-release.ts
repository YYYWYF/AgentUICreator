import path from "node:path";
import { z } from "zod";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import type { PluginResponse } from "./backend-plugin-process.js";
import type { Definition } from "./plugin-definition.js";

type Messages = typeof zhCN.scaffold;
type Manifest = PluginResponse<"pack">["manifest"];
const list = z.array(z.string());
export const releaseSnapshotSchema = z.strictObject({
  npm: list,
  backend: z.strictObject({
    name: z.string(), version: z.string(), dependencies: list,
    env: z.array(z.strictObject({ name: z.string(), required: z.boolean() })),
  }).optional(),
});

/** Save only facts needed for the next comparison. Direct references may contain credentials. */
export function releaseSnapshot(
  dependencies: readonly { name: string; range?: string | undefined; plugins?: string[] | undefined }[],
  manifest?: Manifest,
): z.infer<typeof releaseSnapshotSchema> {
  const npm = dependencies.map(({ name, range, plugins }) => {
    const spec = range && !/[:/\\]/u.test(range) ? range : range ? "…" : "*";
    return name + "@" + spec + (plugins?.length ? " (" + [...plugins].sort().join(", ") + ")" : "");
  }).sort();
  if (!manifest) return { npm };
  return {
    npm, backend: {
      name: manifest.name, version: manifest.version,
      dependencies: (manifest.dependencies ?? []).map(publicRequirement).sort(),
      env: (manifest.env ?? []).map(({ name, required }) => ({ name, required })),
    },
  };
}

function publicRequirement(requirement: string) {
  return requirement.replace(/\s*@.*$/u, " @ …");
}

function backendFacts(definition: Definition | undefined) {
  const input = definition?.backend;
  if (!input) return;
  if ("archive" in input) return { source: input.archive };
  const manifest = definition?.lastExport?.backend;
  return {
    source: input.source ? path.posix.join(input.project, input.source) : input.project,
    name: manifest?.name ?? input.name, version: manifest?.version ?? input.version,
    dependencies: manifest?.dependencies ?? input.dependencies, env: manifest?.env,
  };
}

/** Compare the selected definition with this export, without opening historical ZIPs. */
export function releasePreview(previous: Definition | undefined, current: Definition, messages: Messages) {
  const lines: string[] = [];
  function field(label: string, old: string | undefined, next: string | undefined) {
    if (!old && !next) return;
    const value = next ?? "—";
    lines.push(label + "    " + (previous && old !== next ? (old ?? "—") + " → " : "") + value);
  }
  const role = (required: boolean) => required ? messages.pluginRequiredItem : messages.pluginOptionalItem;
  const prior = new Map(previous?.frontend?.plugins.map(item => [item.id, item.required]));
  if (previous) {
    field(messages.pluginBusinessIdLabel, previous.id, current.id);
    field(messages.pluginVersion, previous.version, current.version);
    field(messages.pluginProject, previous.frontend?.project, current.frontend?.project);
    for (const item of current.frontend?.plugins ?? []) {
      const old = prior.get(item.id);
      const change = old === undefined ? messages.pluginReleaseAdded
        : old === item.required ? messages.pluginReleaseKept : role(old) + " →";
      lines.push([item.id, change, role(item.required)].join("    "));
      prior.delete(item.id);
    }
    for (const [id, required] of prior) lines.push([id, messages.pluginReleaseRemoved, role(required)].join("    "));
  }
  function summary(present: boolean, values: string[] | undefined) {
    if (!present) return;
    return values ? [...values].sort().join(", ") || "∅" : messages.pluginReleaseUnknown;
  }
  field("npm", summary(!!previous?.frontend, previous?.lastExport?.npm), summary(!!current.frontend, current.lastExport?.npm));
  const before = backendFacts(previous);
  const after = backendFacts(current);
  const env = (facts: typeof before) => facts?.env?.map(item => item.name + " (" +
    (item.required ? messages.pluginEnvRequired : messages.pluginEnvOptional) + ")");
  field(messages.pluginReleaseSource, before?.source, after?.source);
  field(messages.pluginReleaseBackend, before && (before.name ?? messages.pluginReleaseUnknown),
    after && (after.name ?? messages.pluginReleaseUnknown));
  field(messages.pluginReleaseBackendVersion, before && (before.version ?? messages.pluginReleaseUnknown),
    after && (after.version ?? messages.pluginReleaseUnknown));
  field("Python", summary(!!before, before?.dependencies?.map(publicRequirement)), summary(!!after, after?.dependencies?.map(publicRequirement)));
  field(messages.pluginBackendEnv, summary(!!before, env(before)), summary(!!after, env(after)));
  if (current.backend && "archive" in current.backend) lines.push(messages.pluginReleaseOffline);
  if (previous && previous.id === current.id && previous.version === current.version) lines.push(messages.pluginReleaseSameVersion);
  return lines;
}
