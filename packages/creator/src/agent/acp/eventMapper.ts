import { randomUUID } from "node:crypto";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { isRecord, type Publish } from "../runtimeContract.js";
import { creatorMcpToolName } from "./mcpToolName.js";

const emptyTools: ReadonlySet<string> = new Set();
const titleTokenPattern = /^([A-Za-z0-9_/:.-]+)(?:$|[ (])/u;
const exactToolTokenPattern = /^[A-Za-z0-9_/:.-]+$/u;

function resolveDisplayToolName(
  title: string,
  rawInput: unknown,
  registeredTools: ReadonlySet<string>,
): string {
  const token = titleTokenPattern.exec(title.trim())?.[1];
  if (token === "mcp_invoke" && isRecord(rawInput) && typeof rawInput.tool_name === "string") {
    const inner = rawInput.tool_name.trim();
    if (inner && inner !== "mcp_invoke" && exactToolTokenPattern.test(inner)) {
      return creatorMcpToolName(inner, registeredTools) ?? inner;
    }
  }
  return creatorMcpToolName(title, registeredTools) ?? title;
}

export class AcpEventMapper {
  #messageId: string | undefined;
  #tools = new Map<string, { id: string; argsSent: boolean }>();
  #closedTools = new Set<string>();
  #tail = Promise.resolve();
  readonly #registeredTools: ReadonlySet<string>;
  textSent = false;
  toolCalls = 0;

  constructor(
    readonly publish: Publish,
    readonly telemetry: (update: SessionUpdate) => void = () => {},
    registeredTools: ReadonlySet<string> = emptyTools,
  ) {
    this.#registeredTools = registeredTools;
  }

  update(update: SessionUpdate): Promise<void> {
    this.#tail = this.#tail.then(() => this.#map(update));
    return this.#tail;
  }

  async #map(update: SessionUpdate) {
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
        if (update.content.type !== "text" || !update.content.text) return;
        if (!this.#messageId) {
          this.#messageId = randomUUID();
          await this.publish({ type: "TEXT_MESSAGE_START", role: "assistant", messageId: this.#messageId });
        }
        this.textSent = true;
        await this.publish({ type: "TEXT_MESSAGE_CONTENT", messageId: this.#messageId, delta: update.content.text });
        return;
      case "tool_call":
      case "tool_call_update": {
        const { toolCallId, status, rawInput, rawOutput, content } = update;
        if (this.#closedTools.has(toolCallId)) return;
        await this.#closeMessage();
        let call = this.#tools.get(toolCallId);
        if (!call) {
          call = { id: randomUUID(), argsSent: false };
          this.#tools.set(toolCallId, call);
          this.toolCalls++;
          const title = update.title ?? "tool";
          await this.publish({ type: "TOOL_CALL_START", toolCallId: call.id, toolCallName: resolveDisplayToolName(title, rawInput, this.#registeredTools) });
        }
        const { id } = call;
        if (!call.argsSent && rawInput !== undefined && rawInput !== null) {
          call.argsSent = true;
          await this.publish({ type: "TOOL_CALL_ARGS", toolCallId: id, delta: JSON.stringify(rawInput) });
        }
        if (status === "completed" || status === "failed") {
          this.#tools.delete(toolCallId);
          this.#closedTools.add(toolCallId);
          await this.publish({ type: "TOOL_CALL_END", toolCallId: id });
          const summary = content?.flatMap(item => item.type === "content" && item.content.type === "text" ? [item.content.text] : []).join("\n");
          await this.publish({ type: "TOOL_CALL_RESULT", toolCallId: id, messageId: randomUUID(), role: "tool",
            content: summary || (typeof rawOutput === "string" ? rawOutput : JSON.stringify(rawOutput ?? { status })) });
        }
        return;
      }
      default: this.telemetry(update);
    }
  }

  async #closeMessage() {
    const messageId = this.#messageId;
    if (messageId) {
      this.#messageId = undefined;
      await this.publish({ type: "TEXT_MESSAGE_END", messageId });
    }
  }

  async close() {
    await this.#tail;
    await this.#closeMessage();
    for (const [key, { id }] of this.#tools) {
      this.#closedTools.add(key);
      await this.publish({ type: "TOOL_CALL_END", toolCallId: id });
    }
    this.#tools.clear();
  }
}
