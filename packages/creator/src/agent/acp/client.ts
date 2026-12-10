import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { ClientSideConnection, ndJsonStream, PROTOCOL_VERSION, type AgentCapabilities, type Client, type McpServer, type SessionNotification } from "@agentclientprotocol/sdk";
import { terminateProcessTree } from "../../processTree.js";
import { isRecord } from "../runtimeContract.js";
import type { AcpAgentCommand } from "./discovery.js";

export const ACP_MAX_FRAME_BYTES = 8 * 1024 * 1024;
const cancelled = { outcome: { outcome: "cancelled" } } as const;
type TurnHandler = Pick<Client, "sessionUpdate" | "requestPermission" | "unstable_createElicitation">;

export function acpError(code: string, message = code): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

function guardFrames(): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let fragments: Uint8Array[] = [];
  let size = 0;
  return new TransformStream({
    transform(chunk, controller) {
      for (let start = 0; start < chunk.length;) {
        const end = chunk.indexOf(10, start);
        const part = chunk.subarray(start, end < 0 ? chunk.length : end);
        size += part.length;
        if (size > ACP_MAX_FRAME_BYTES) throw acpError("CREATOR_ACP_FRAME_TOO_LARGE");
        fragments.push(part);
        if (end < 0) break;
        const bytes = Buffer.concat(fragments, size);
        try {
          const value: unknown = JSON.parse(decoder.decode(bytes));
          if (!isRecord(value) || value.jsonrpc !== "2.0" ||
            (typeof value.method !== "string" && typeof value.id !== "string" && typeof value.id !== "number" && value.id !== null)) {
            throw new Error("Invalid frame");
          }
        } catch { throw acpError("CREATOR_ACP_FRAME_INVALID"); }
        controller.enqueue(Buffer.concat([bytes, Buffer.from("\n")]));
        fragments = [];
        size = 0;
        start = end + 1;
      }
    },
    flush() { if (size) throw acpError("CREATOR_ACP_FRAME_INVALID"); },
  });
}

function deadline<T>(task: Promise<T>, ms: number, code: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(acpError(code)), ms);
    void task.then(resolve, reject).finally(() => clearTimeout(timeout));
  });
}

export class AcpClient {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #connection: ClientSideConnection;
  readonly #turns = new Map<string, TurnHandler>();
  readonly #closed: Promise<void>;
  #disposing?: Promise<void>;
  #cancelTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #failure?: Error;
  #capabilities: AgentCapabilities | undefined;
  constructor(command: AcpAgentCommand, readonly root: string, readonly timeout: number) {
    this.#child = spawn(command.executable, [...command.args], {
      cwd: root, env: command.env, stdio: ["pipe", "pipe", "pipe"],
      shell: false, windowsHide: true, detached: process.platform !== "win32",
    });
    const child = this.#child;
    this.#closed = new Promise(resolve => child.once("close", () => resolve()));
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.on("error", () => { this.#failure ??= acpError("CREATOR_ACP_PROCESS_FAILED"); });
    child.on("exit", (code, signal) => {
      if (!this.#disposing && (code !== 0 || signal)) {
        this.#failure ??= acpError("CREATOR_ACP_PROCESS_EXITED", `ACP Agent exited (${signal ?? code}).`);
      }
    });
    const input = (Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>).pipeThrough(guardFrames());
    // Forward transport errors separately because the SDK reports pending RPCs as closed.
    const reader = input.getReader();
    const guarded = new ReadableStream<Uint8Array>({
      pull: async controller => {
        try {
          const chunk = await reader.read();
          if (chunk.done) controller.close();
          else controller.enqueue(chunk.value);
        } catch (error) {
          this.#failure = error instanceof Error && "code" in error ? error : acpError("CREATOR_ACP_PROCESS_FAILED");
          controller.error(this.#failure);
        }
      },
      cancel: reason => reader.cancel(reason),
    });
    const stream = ndJsonStream(Writable.toWeb(child.stdin) as WritableStream<Uint8Array>, guarded);
    this.#connection = new ClientSideConnection(() => ({
      sessionUpdate: async (request: SessionNotification) => { await this.#turns.get(request.sessionId)?.sessionUpdate?.(request); },
      requestPermission: async request => this.#turns.get(request.sessionId)?.requestPermission(request) ?? cancelled,
      unstable_createElicitation: async request => request.mode === "form" && "sessionId" in request && request.sessionId
        ? this.#turns.get(request.sessionId)?.unstable_createElicitation?.(request) ?? { action: "cancel" }
        : { action: "cancel" },
    }), stream);
    void this.#connection.closed.then(() => this.dispose()).catch(() => {});
  }

  get usable(): boolean { return !this.#disposing && !this.#connection.signal.aborted && !this.#failure; }
  get connectionSignal(): AbortSignal { return this.#connection.signal; }
  get supportsAdditionalDirectories(): boolean {
    const capability = this.#capabilities?.sessionCapabilities?.additionalDirectories;
    return capability !== undefined && capability !== null;
  }

  async initialize(version: string) {
    const result = await this.#handshake(this.#connection.initialize({
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} } },
      clientInfo: { name: "agent-ui-creator", version },
    }));
    if (result.protocolVersion !== PROTOCOL_VERSION) throw acpError("CREATOR_ACP_PROTOCOL_UNSUPPORTED");
    this.#capabilities = result.agentCapabilities;
  }

  async newSession(mcpServers: McpServer[], additionalDirectories?: readonly string[]) {
    if (mcpServers.some(server => "type" in server && server.type === "http") && this.#capabilities?.mcpCapabilities?.http !== true) {
      throw acpError("CREATOR_ACP_HTTP_MCP_UNSUPPORTED", "The selected ACP Agent does not advertise HTTP MCP support.");
    }
    const useAdditionalDirectories = Boolean(additionalDirectories?.length && this.supportsAdditionalDirectories);
    const opened = await this.#handshake(this.#connection.newSession({
      cwd: this.root,
      mcpServers,
      ...(useAdditionalDirectories && additionalDirectories ? { additionalDirectories: [...additionalDirectories] } : {}),
    }));
    const { sessionId, modes } = opened;
    const base = { sessionId, additionalDirectoriesSupported: useAdditionalDirectories };
    if (modes?.currentModeId === "default") return { ...base, defaultModeSupported: true, currentModeId: "default" };
    if (modes && !modes.availableModes.some(mode => mode.id === "default")) {
      return { ...base, defaultModeSupported: false, currentModeId: modes.currentModeId };
    }
    try { await this.#handshake(this.#connection.setSessionMode({ sessionId, modeId: "default" })); }
    catch (error) {
      if (!this.usable || !(error instanceof Error && "code" in error && typeof error.code === "number")) throw error;
      // Some standard ACP implementations omit session modes or do not define "default".
      return { ...base, defaultModeSupported: false, currentModeId: modes?.currentModeId };
    }
    return { ...base, defaultModeSupported: true, currentModeId: "default" };
  }

  async #handshake<T>(task: Promise<T>): Promise<T> {
    try { return await deadline(task, this.timeout, "CREATOR_ACP_HANDSHAKE_TIMEOUT"); }
    catch (error) { throw this.#failure ?? error; }
  }

  async prompt(sessionId: string, text: string, handler: TurnHandler) {
    if (this.#turns.has(sessionId)) throw acpError("CREATOR_ACP_TURN_ACTIVE");
    this.#turns.set(sessionId, handler);
    try { return await this.#connection.prompt({ sessionId, prompt: [{ type: "text", text }] }); }
    catch (error) { throw this.#failure ?? error; }
    finally {
      this.#turns.delete(sessionId);
      clearTimeout(this.#cancelTimers.get(sessionId));
      this.#cancelTimers.delete(sessionId);
    }
  }

  cancel(sessionId: string) {
    if (!this.#turns.has(sessionId) || this.#cancelTimers.has(sessionId)) return;
    this.#cancelTimers.set(sessionId, setTimeout(() => {
      this.#failure = acpError("CREATOR_ACP_CANCEL_TIMEOUT");
      void this.dispose().catch(() => {});
    }, 10_000));
    void this.#connection.cancel({ sessionId }).catch(() => {});
  }

  dispose(): Promise<void> {
    this.#disposing ??= this.#shutdown();
    return this.#disposing;
  }

  async #shutdown() {
    for (const timer of this.#cancelTimers.values()) clearTimeout(timer);
    this.#cancelTimers.clear();
    this.#child.stdin.end();
    try { await deadline(this.#closed, 3_000, "CREATOR_ACP_EOF_TIMEOUT"); }
    catch { await terminateProcessTree(this.#child, 3_000); }
  }
}
