import { describe, expect, it, vi } from "vitest";
import { snapshotAgentUIContext, createAgentRuntime, type AgentUIContext, type AgentSendOptions, type AgentTransport } from "../src/index.js";
import { MockAgentTransport } from "../src/testing/index.js";

describe("business ctx snapshots", () => {
  it("detaches nested objects, accepts shared values and preserves JSON keys", () => {
    const nested = { selected: ["one", null, true, 2] };
    const ctx = { nested, same: nested, ...JSON.parse('{"__proto__":{"safe":true}}') };
    const snapshot = snapshotAgentUIContext(ctx)!;
    nested.selected[0] = "changed";
    expect(snapshot.nested).toEqual({ selected: ["one", null, true, 2] });
    expect(snapshot.same).toEqual(snapshot.nested);
    expect(Object.hasOwn(snapshot, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(snapshot)).toBe(Object.prototype);
    expect(snapshotAgentUIContext(undefined)).toBeUndefined();
  });

  it("uses standard JSON conversion for dates, omitted fields, arrays and custom values", () => {
    const date = new Date("2026-12-09T00:00:00.000Z");
    const snapshot = snapshotAgentUIContext({
      date,
      omitted: undefined,
      fn: () => 1,
      symbol: Symbol("omitted"),
      [Symbol("key")]: "omitted",
      numbers: [NaN, Infinity, -Infinity],
      list: [undefined, () => 1, Symbol("item")],
      map: new Map([["key", "value"]]),
      custom: { toJSON: () => ({ id: "one" }) },
    });
    date.setUTCFullYear(2027);
    expect(snapshot).toEqual({
      date: "2026-12-09T00:00:00.000Z",
      numbers: [null, null, null],
      list: [null, null, null],
      map: {},
      custom: { id: "one" },
    });
  });

  it.each([
    { value: BigInt(1) },
    { toJSON: () => { throw new Error("conversion failed"); } },
    { toJSON: () => undefined },
  ])("reports failed JSON conversion: %s", ctx => {
    expect(() => snapshotAgentUIContext(ctx)).toThrowError("AGENT_UI_INVALID_CTX");
  });

  it("rejects cycles and snapshots options before delegating to a transport", async () => {
    const ctx: Record<string, unknown> = {};
    ctx.self = ctx;
    expect(() => snapshotAgentUIContext(ctx as AgentUIContext)).toThrowError("AGENT_UI_INVALID_CTX");
    const transport: AgentTransport = new MockAgentTransport();
    const send = vi.spyOn(transport, "sendMessage").mockResolvedValue(undefined);
    const runtime = createAgentRuntime({ transport });
    const options: AgentSendOptions = { ctx: { order: { id: "one" } } };
    await runtime.sendMessage("hello", options);
    expect(send).toHaveBeenCalledWith({ content: "hello" }, options);
    expect(send.mock.calls[0]![1]?.ctx).not.toBe(options.ctx);
    await expect(runtime.sendMessage("invalid", { ctx: ctx as AgentUIContext })).rejects.toMatchObject({ code: "AGENT_UI_INVALID_CTX" });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
