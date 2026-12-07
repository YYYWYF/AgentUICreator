// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { UIPluginDefinition } from "../src/contracts/index.js";
import { PluginServiceConsumerContext, PluginServiceRuntimeProvider, usePluginService } from "../src/plugin-api/PluginServiceContext.js";
import { parseAppUIRuntimeModel } from "../src/ui/framework/contracts/app-ui-runtime-model.js";
import { createPluginRegistry } from "../src/ui/runtime/plugins/PluginRegistry.js";
import { PluginServiceRuntime } from "../src/ui/runtime/plugins/PluginServiceRuntime.js";
import { createPluginCapabilityCatalog } from "../src/ui/runtime/composition/PluginCapabilityCatalog.js";

const roots: Root[] = [];
const runtimes: PluginServiceRuntime[] = [];
afterEach(() => act(() => {
  roots.splice(0).forEach(root => root.unmount());
  runtimes.splice(0).forEach(runtime => runtime.dispose());
}));
const actions = {
  sendMessage: async () => {}, resumeInterrupts: async () => {},
  startNewConversation: async () => {}, abortRun: () => {},
};
function definition(id: string, fields: Partial<UIPluginDefinition> = {}): UIPluginDefinition {
  return {
    manifest: { id, name: id, description: "Service read test", version: "1.0.0", capabilities: ["headless"] },
    Component: () => null, ...fields,
  };
}
function model(providerEnabled = true) {
  return parseAppUIRuntimeModel({
    root: { type: "slot", id: "root", slotId: "root" },
    pluginInstances: {
      consumer: { id: "consumer", pluginId: "consumer", enabled: true },
      provider: { id: "provider", pluginId: "provider", enabled: providerEnabled },
    },
  });
}
function runtime() {
  const value = new PluginServiceRuntime();
  runtimes.push(value);
  return value;
}
const shared = { available: true };
function provider() {
  return definition("provider", {
    provides: ["test.shared"],
    setup: ({ services }) => { services.provide("test.shared", shared); },
  });
}

it("reads missing services during setup without declarations", () => {
  let observed: unknown = "not-called";
  const consumer = definition("consumer", { setup: ({ services }) => { observed = services.get("test.missing"); } });
  const services = runtime();
  services.reconcile(model(false), createPluginRegistry([consumer]), actions);
  expect(observed).toBeUndefined();
  expect(services.getActivation("consumer")?.status).toBe("active");
});

it("reads a registered service during setup without declarations", () => {
  let observed: unknown;
  const consumer = definition("consumer", { setup: ({ services }) => { observed = services.get("test.shared"); } });
  const input = model();
  delete input.pluginInstances.provider;
  input.pluginInstances["a-provider"] = { id: "a-provider", pluginId: "provider", enabled: true };
  const services = runtime();
  services.reconcile(input, createPluginRegistry([consumer, provider()]), actions);
  expect(observed).toBe(shared);
  expect(services.getActivation("consumer")?.status).toBe("active");
});

it("keeps inject ordering and leaves consumers pending when required services are missing", () => {
  const order: string[] = [];
  const setup = vi.fn(() => { order.push("consumer"); });
  const consumer = definition("consumer", { inject: ["test.shared"], setup });
  const source = provider();
  const registry = createPluginRegistry([consumer, { ...source, setup: context => {
    order.push("provider"); source.setup?.(context);
  } }]);
  const services = runtime();
  services.reconcile(model(false), registry, actions);
  expect(setup).not.toHaveBeenCalled();
  expect(services.getActivation("consumer")?.status).toBe("pending");
  services.reconcile(model(), registry, actions);
  expect(order).toEqual(["provider", "consumer"]);
});

it("ignores optionalInject values without validating or changing activation order", () => {
  let observed: unknown;
  const source = { ...provider(), optionalInject: ["", "test.shared"] };
  const consumer = definition("consumer", {
    optionalInject: ["test.shared"],
    setup: ({ services }) => { observed = services.get("test.shared"); },
  });
  const services = runtime();
  services.reconcile(model(), createPluginRegistry([consumer, source]), actions);
  expect(observed).toBeUndefined();
  expect(services.getActivation("consumer")?.status).toBe("active");
  expect(() => createPluginRegistry([{ ...consumer, inject: ["test.shared"] }])).not.toThrow();
});

it("lets undeclared component reads follow service availability and fall back when removed", async () => {
  const services = runtime();
  const registry = createPluginRegistry([definition("consumer"), provider()]);
  services.reconcile(model(false), registry, actions);
  function Probe() {
    const value = usePluginService("test.shared");
    return <span>{value === undefined ? "missing" : "available"}</span>;
  }
  const container = document.createElement("div");
  const root = createRoot(container); roots.push(root);
  await act(async () => root.render(
    <PluginServiceRuntimeProvider runtime={services}>
      <PluginServiceConsumerContext.Provider value={{ pluginId: "consumer", instanceId: "consumer", provides: [], inject: [], optionalInject: [] }}>
        <Probe />
      </PluginServiceConsumerContext.Provider>
    </PluginServiceRuntimeProvider>,
  ));
  expect(container.textContent).toBe("missing");
  await act(async () => services.reconcile(model(), registry, actions));
  expect(container.textContent).toBe("available");
  await act(async () => services.reconcile(model(false), registry, actions));
  expect(container.textContent).toBe("missing");
});

it("accepts capability catalogs without optionalInject", () => {
  const source = provider();
  const catalog = createPluginCapabilityCatalog([{
    manifest: source.manifest, provides: ["test.shared"], inject: [], loadDefinition: async () => source,
  }]);
  expect(catalog.get("provider")?.optionalInject).toBeUndefined();
  expect(() => createPluginCapabilityCatalog([{ manifest: source.manifest, provides: [], inject: [], optionalInject: [""], loadDefinition: async () => source }])).not.toThrow();
});

it("still rejects undeclared service registration", () => {
  const services = runtime();
  const consumer = definition("consumer", { setup: ({ services }) => { services.provide("test.shared", shared); } });
  services.reconcile(model(false), createPluginRegistry([consumer]), actions);
  expect(services.getActivation("consumer")?.status).toBe("failed");
});
