import { describe, expect, it, vi } from "vitest";
import type { UIPluginDefinition, UIPluginManifest } from "../src/contracts/index.js";
import {
  createPluginCapabilityCatalog,
  type PluginCapabilityInput,
} from "../src/ui/runtime/composition/PluginCapabilityCatalog.js";
import { buildRuntimeComposition } from "../src/ui/runtime/composition/RuntimeCompositionBuilder.js";
import { PluginServiceRuntime } from "../src/ui/runtime/plugins/PluginServiceRuntime.js";

function plugin(id: string, overrides: Partial<UIPluginDefinition> = {}): UIPluginDefinition {
  return {
    manifest: { id, name: id, description: "Current plugin", version: "0.0.2" },
    Component: () => null,
    ...overrides,
  };
}

function capability(
  definition: UIPluginDefinition,
  snapshot: Partial<PluginCapabilityInput> = {},
): PluginCapabilityInput {
  return {
    manifest: definition.manifest,
    provides: definition.provides ?? [],
    inject: definition.inject ?? [],
    optionalInject: definition.optionalInject ?? [],
    loadDefinition: async () => definition,
    ...snapshot,
  };
}

function modelFor(...pluginIds: string[]) {
  return { root: { type: "slot", plugins: pluginIds.map(pluginId => ({ id: pluginId, pluginId })) } };
}

function build(model: unknown, entries: readonly PluginCapabilityInput[]) {
  return buildRuntimeComposition({
    appUIModelSource: JSON.stringify(model),
    capabilityCatalog: createPluginCapabilityCatalog(entries),
    capabilityCatalogRevision: "a".repeat(64),
  });
}

const actions = {
  sendMessage: async () => {},
  resumeInterrupts: async () => {},
  startNewConversation: async () => {},
  abortRun: () => {},
};

describe("composition startup with generated metadata from an earlier release", () => {
  const metadataChanges: { field: string; manifest: Partial<UIPluginManifest> }[] = [
    { field: "name", manifest: { name: "Previous name" } },
    { field: "description", manifest: { description: "Previous description" } },
    { field: "version", manifest: { version: "0.0.1" } },
    { field: "authoring", manifest: { authoring: { intents: ["Previous intent"], recommendedSize: { width: 280 } } } },
    { field: "sidebar presentation", manifest: { sidebar: { icon: "folder", labels: { "en-US": "Previous label" } } } },
    { field: "width advice", manifest: { layout: { width: "wide" } } },
    { field: "data consumption metadata", manifest: { data: { messages: true, state: true } } },
  ];

  it.each(metadataChanges)("accepts changed $field without matching the generated copy", async ({ manifest }) => {
    const definition = plugin("sample");
    const result = await build(modelFor("sample"), [
      capability(definition, { manifest: { ...definition.manifest, ...manifest } }),
    ]);

    expect(result.activeRegistry.get("sample")?.manifest).toEqual(definition.manifest);
  });

  it("accepts removed navigation slots when the current layout no longer uses them", async () => {
    const definition = plugin("navigation-menu");
    const result = await build(modelFor("navigation-menu"), [capability(definition, {
      manifest: {
        ...definition.manifest,
        description: "Previous sidebar presentation",
        slots: { children: {
          header: { description: "Previous identity slot", cardinality: "one", optional: true },
          content: { description: "Previous history slot", cardinality: "one", optional: true },
        } },
      },
    })]);

    expect(result.compositionCatalog["navigation-menu"]?.childSlots).toEqual({});
    expect(result.runtimeModel.pluginInstances["navigation-menu"]?.enabled).toBe(true);
  });

  it("uses current slot contracts despite changed descriptions, defaults and capability order", async () => {
    const definition = plugin("container", { manifest: {
      ...plugin("container").manifest,
      capabilities: ["container", "navigation"],
      slots: { children: { body: { description: "Current body", cardinality: "one", optional: true } } },
    } });
    const result = await build(modelFor("container"), [capability(definition, {
      manifest: {
        ...definition.manifest,
        capabilities: ["navigation", "container"],
        requiresRenderScope: false,
        slots: { children: { body: { description: "Previous body", cardinality: "one", optional: true, mode: "content" } } },
      },
    })]);

    expect(result.compositionCatalog.container?.childSlots).toEqual(definition.manifest.slots?.children);
  });

  it("activates current service contracts while optional services remain absent", async () => {
    const provider = plugin("provider", {
      manifest: { ...plugin("provider").manifest, capabilities: ["headless"] },
      provides: ["current.value"],
      setup: ({ services }) => { services.provide("current.value", 42); },
    });
    const setup = vi.fn<NonNullable<UIPluginDefinition["setup"]>>();
    const consumer = plugin("consumer", {
      inject: ["current.value"], optionalInject: ["current.optional"], setup,
    });
    const result = await build({
      ...modelFor("consumer"), applicationPlugins: [{ id: "provider", pluginId: "provider" }],
    }, [
      capability(provider, { provides: ["previous.value"] }),
      capability(consumer, { inject: ["previous.value"], optionalInject: ["previous.optional"] }),
    ]);
    const runtime = new PluginServiceRuntime();
    try {
      runtime.reconcile(result.runtimeModel, result.activeRegistry, actions);
      expect(runtime.get("current.value")).toBe(42);
      expect(runtime.get("current.optional")).toBeUndefined();
      expect(runtime.getActivation("consumer")?.status).toBe("active");
      expect(setup).toHaveBeenCalledOnce();
    } finally { runtime.dispose(); }
  });

  it("still rejects an implementation with a different plugin identity", async () => {
    await expect(build(modelFor("requested"), [
      capability(plugin("different"), { manifest: plugin("requested").manifest }),
    ])).rejects.toThrow('UI plugin capability "requested" loaded definition "different"');
  });

  it("still rejects a removed slot used by the current layout", async () => {
    const parent = plugin("parent");
    const child = plugin("child");
    await expect(build({ root: { type: "slot", plugins: [{
      pluginId: "parent", slots: { removed: [{ pluginId: "child" }] },
    }] } }, [capability(parent, { manifest: {
      ...parent.manifest,
      slots: { children: { removed: { description: "Previous slot", cardinality: "one", optional: true } } },
    } }), capability(child)])).rejects.toThrow('uses undeclared local child Slot "removed"');
  });

  it("still keeps a consumer pending when its current required service is missing", async () => {
    const definition = plugin("consumer", { inject: ["current.required"] });
    const result = await build(modelFor("consumer"), [capability(definition, { inject: [] })]);
    const runtime = new PluginServiceRuntime();
    try {
      runtime.reconcile(result.runtimeModel, result.activeRegistry, actions);
      expect(runtime.getActivation("consumer")).toEqual({ status: "pending", missingServices: ["current.required"] });
    } finally { runtime.dispose(); }
  });

  it("still rejects missing foundation dependencies from the current gate definition", async () => {
    const gate = plugin("gate", {
      manifest: { ...plugin("gate").manifest, application: { gate: { service: "auth.gate" } } },
      provides: ["auth.gate"], inject: ["auth.session"],
    });
    await expect(build({
      ...modelFor(), applicationPlugins: [{ pluginId: "gate" }],
    }, [capability(gate, { manifest: plugin("gate").manifest, provides: [], inject: [] })]))
      .rejects.toThrow('foundation dependency "auth.session"');
  });

  it("still rejects conflicting Data Message UI registrations in current definitions", async () => {
    const definitions = ["first", "second"].map(id => plugin(id, {
      manifest: { ...plugin(id).manifest, data: { messageUI: true } },
      dataMessageUIs: [{ name: "chart", render: () => null }],
    }));
    await expect(build({
      ...modelFor(), applicationPlugins: definitions.map(({ manifest }) => ({ pluginId: manifest.id })),
    }, definitions.map(definition => capability(definition, { manifest: plugin(definition.manifest.id).manifest }))))
      .rejects.toThrow("DATA_MESSAGE_UI_NAME_CONFLICT");
  });

  it("still rejects conflicting Tool UI registrations in current definitions", async () => {
    const definitions = ["first", "second"].map(id => plugin(id, {
      toolkit: { demo: { type: "backend", display: "standalone", render: () => null } },
    }));
    await expect(build(modelFor("first", "second"), definitions.map(definition => capability(definition))))
      .rejects.toThrow("Duplicate Tool UI registration: demo");
  });
});
