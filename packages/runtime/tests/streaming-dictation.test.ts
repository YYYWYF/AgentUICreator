import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runInNewContext } from "node:vm";
import { createDictationAdapter } from "../src/service-adapters.js";
import { DictationPCM, dictationWorkletSource } from "../src/dictation-pcm.js";
import { enUS } from "../src/locales/en-US.js";

const messages = enUS.serviceAdapters;
beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function fixture() {
  const track = { stop: vi.fn() };
  const disconnect = vi.fn();
  const connect = vi.fn();
  const closeAudio = vi.fn(async () => {});
  const addModule = vi.fn(async (_url: string) => {});
  class Context {
    sampleRate = 48000; destination = {};
    audioWorklet = { addModule };
    resume = vi.fn(async () => {});
    close = closeAudio;
    createMediaStreamSource() { return { connect, disconnect }; }
  }
  let capture!: Capture;
  class Capture {
    port = {
      onmessage: null as ((event: { data: unknown }) => void) | null,
      postMessage: vi.fn(() => this.emit("stopped")),
      close: vi.fn(),
    };
    connect = vi.fn(); disconnect = disconnect;
    constructor() { capture = this; }
    emit(data: unknown) { this.port.onmessage?.({ data }); }
  }
  let socket!: Socket;
  class Socket {
    static OPEN = 1;
    readyState = 0; bufferedAmount = 0; binaryType = "";
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    send = vi.fn<(data: string | ArrayBuffer) => void>();
    close = vi.fn(() => { this.readyState = 3; });
    constructor(readonly url: string) { socket = this; }
    open() { this.readyState = 1; this.onopen?.(); }
    message(action: string, payload?: unknown) { this.onmessage?.({ data: JSON.stringify({ action, payload }) }); }
  }
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) } });
  vi.stubGlobal("AudioContext", Context);
  vi.stubGlobal("AudioWorkletNode", Capture);
  vi.stubGlobal("WebSocket", Socket);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:worklet");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const error = vi.fn();
  const session = createDictationAdapter({ websocketUrl: "wss://speech.test/ws/asr" }, messages, error)!.listen();
  const speech = vi.fn(); const end = vi.fn(); const start = vi.fn();
  session.onSpeech(speech); session.onSpeechEnd(end); session.onSpeechStart(start);
  return { session, speech, end, start, error, track, connect, disconnect, closeAudio, addModule, revoke,
    get socket() { return socket; }, get capture() { return capture; } };
}

describe("streaming ASR protocol", () => {
  it("sends Start first, waits for ack, then sends paced 3200-byte PCM frames", async () => {
    const f = fixture(); await settle();
    expect(f.revoke).toHaveBeenCalledWith("blob:worklet");
    expect(f.socket.binaryType).toBe("arraybuffer");
    f.socket.open();
    expect(JSON.parse(String(f.socket.send.mock.calls[0]![0]))).toEqual({ action: "Start", filename: expect.any(String), convert: false });
    f.capture.emit(new Float32Array(4800).fill(0.5));
    await vi.advanceTimersByTimeAsync(300);
    expect(f.socket.send).toHaveBeenCalledTimes(1);
    expect(f.connect).not.toHaveBeenCalled();
    f.socket.message("TranscribeStarted"); f.socket.message("TranscribeStarted");
    expect(f.start).toHaveBeenCalledOnce();
    f.capture.emit(new Float32Array(9600).fill(0.5));
    await vi.advanceTimersByTimeAsync(100);
    expect(f.socket.send).toHaveBeenCalledTimes(2);
    const frame = f.socket.send.mock.calls[1]![0];
    expect(frame).toBeInstanceOf(ArrayBuffer);
    if (!(frame instanceof ArrayBuffer)) throw new Error("Expected PCM");
    expect(frame.byteLength).toBe(3200);
    expect(new DataView(frame).getInt16(0, true)).toBe(16384);
    await vi.advanceTimersByTimeAsync(100);
    expect(f.socket.send).toHaveBeenCalledTimes(3);
    f.session.cancel();
  });

  it("overwrites hypotheses, locks final sentences, and keeps tail results after Stop", async () => {
    const f = fixture(); await settle(); f.socket.open(); f.socket.message("TranscribeStarted");
    f.socket.message("BeginOfSentence");
    f.socket.message("ResultUpdated", { sentence_index: 0, text: "那" });
    f.socket.message("ResultUpdated", { sentence_index: 0, text: "那我想问" });
    f.socket.message("EndOfSentence", { sentence_index: 0, text: "那我想问一下" });
    f.socket.message("ResultUpdated", { sentence_index: 0, text: "迟到结果" });
    f.socket.message("ResultUpdated", { sentence_index: 1, text: "副卡" });
    expect(f.speech).toHaveBeenLastCalledWith({ transcript: "那我想问一下\n副卡", isFinal: false });
    f.capture.emit(new Float32Array(600).fill(-1));
    const stopped = f.session.stop();
    await vi.advanceTimersByTimeAsync(100);
    expect(f.socket.send.mock.calls.slice(1).map(([data]) => typeof data === "string" ? JSON.parse(data) as unknown : data.byteLength)).toEqual([3200, { action: "Stop" }]);
    expect(f.track.stop).toHaveBeenCalled();
    expect(f.closeAudio).toHaveBeenCalled();
    expect(f.socket.close).not.toHaveBeenCalled();
    expect(f.end).not.toHaveBeenCalled();
    f.socket.message("EndOfSentence", { sentence_index: 1, text: "副卡怎么办" });
    f.socket.message("TranscribeCompleted"); await stopped;
    expect(f.speech).toHaveBeenLastCalledWith({ transcript: "那我想问一下\n副卡怎么办", isFinal: true });
    expect(f.end).toHaveBeenCalledOnce();
    expect(f.socket.close).not.toHaveBeenCalled();
    f.socket.onclose?.({ code: 1000 });
    await vi.advanceTimersByTimeAsync(10000);
    expect(f.socket.close).not.toHaveBeenCalled();
    expect(f.error).not.toHaveBeenCalled();
  });

  it.each([400, 503, 504, 507, 509])("reports TaskFailed %s even if the server then closes normally", async code => {
    const f = fixture(); await settle(); f.socket.open();
    f.socket.message("TaskFailed", { status_code: code, message: "server detail" });
    f.socket.onclose?.({ code: 1000 });
    expect(f.error).toHaveBeenCalledOnce();
    expect(f.error).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining(`(${code})`), cause: expect.objectContaining({ payload: { status_code: code, message: "server detail" } }) }));
    expect(f.session.status).toMatchObject({ type: "ended", reason: "error" });
    expect(f.track.stop).toHaveBeenCalled();
  });

  it.each([1000, 1011])("treats close %s without TranscribeCompleted as incomplete", async code => {
    const f = fixture(); await settle(); f.socket.open(); f.socket.message("TranscribeStarted");
    f.socket.onclose?.({ code });
    expect(f.error).toHaveBeenCalledWith(expect.objectContaining({ message: `${messages.dictationDisconnected} (${code})` }));
    expect(f.session.status).toMatchObject({ type: "ended", reason: "error" });
  });

  it("bounds acknowledgement and completion waits", async () => {
    const f = fixture(); await settle(); f.socket.open();
    await vi.advanceTimersByTimeAsync(15000);
    expect(f.error).toHaveBeenCalledWith(expect.objectContaining({ message: messages.dictationTimeout }));
    const g = fixture(); await settle(); g.socket.open(); g.socket.message("TranscribeStarted");
    const stopped = g.session.stop();
    await vi.advanceTimersByTimeAsync(10100); await stopped;
    expect(g.error).toHaveBeenCalledWith(expect.objectContaining({ message: messages.dictationTimeout }));
  });

  it("cancels pending permission and stops tracks granted afterwards", async () => {
    let grant!: (stream: { getTracks: () => { stop: () => void }[] }) => void;
    const f = fixture(); f.session.cancel();
    // Also cover a separate session whose permission is still pending.
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => new Promise(resolve => { grant = resolve; }) } });
    const session = createDictationAdapter({ websocketUrl: "wss://speech.test/ws/asr" }, messages)!.listen();
    const track = { stop: vi.fn() }; session.cancel(); grant({ getTracks: () => [track] });
    await settle(); await session.stop();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(session.status).toEqual({ type: "ended", reason: "cancelled" });
    expect(f.track.stop).toHaveBeenCalledOnce();
  });

  it("stops before ack without sending audio and ignores late events", async () => {
    const f = fixture(); await settle(); f.socket.open(); await f.session.stop();
    f.socket.message("TranscribeStarted"); f.socket.message("ResultUpdated", { sentence_index: 0, text: "late" });
    expect(f.socket.send).toHaveBeenCalledTimes(1);
    expect(f.start).not.toHaveBeenCalled();
    expect(f.end).toHaveBeenCalledOnce();
  });

  it("reports microphone permission failure and releases the audio context", async () => {
    const f = fixture();
    const permissionError = new Error("permission denied");
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => { throw permissionError; } } });
    const onError = vi.fn();
    const session = createDictationAdapter({ websocketUrl: "wss://speech.test/ws/asr" }, messages, onError)!.listen();
    await settle();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: messages.dictationFailed, cause: permissionError }));
    expect(session.status).toMatchObject({ type: "ended", reason: "error" });
    expect(f.closeAudio).toHaveBeenCalled();
    f.session.cancel();
  });

  it("fails rather than accumulating unbounded audio on a slow connection", async () => {
    const f = fixture(); await settle(); f.socket.open(); f.socket.message("TranscribeStarted");
    f.socket.bufferedAmount = 160001;
    f.capture.emit(new Float32Array(4800)); await vi.advanceTimersByTimeAsync(100);
    expect(f.error).toHaveBeenCalledWith(expect.objectContaining({ message: messages.dictationBacklog }));
    expect(f.track.stop).toHaveBeenCalled();
  });
});

describe("audio conversion", () => {
  it.each([16000, 44100, 48000])("resamples actual %s Hz across chunk boundaries with exact framing and little-endian clipping", rate => {
    const frames: ArrayBuffer[] = [];
    const pcm = new DictationPCM(rate, frame => frames.push(frame));
    const input = new Float32Array(rate).fill(-2);
    for (let i = 0; i < input.length; i += 127) pcm.push(input.subarray(i, i + 127));
    pcm.flush();
    expect(frames).toHaveLength(10);
    for (const frame of frames) {
      expect(frame.byteLength).toBe(3200);
      const view = new DataView(frame);
      for (let i = 0; i < frame.byteLength; i += 2) expect(view.getInt16(i, true)).toBe(-32768);
    }
  });

  it("pads the last short frame without dropping its samples", () => {
    const frames: ArrayBuffer[] = []; const pcm = new DictationPCM(16000, frame => frames.push(frame));
    pcm.push(new Float32Array([1, -1, 0.5])); pcm.flush(); pcm.flush();
    expect(frames).toHaveLength(1);
    expect([...new Uint8Array(frames[0]!).slice(0, 8)]).toEqual([255, 127, 0, 128, 0, 64, 0, 0]);
  });

  it("runs the shipped worklet, mixes stereo to mono and flushes its partial buffer before stopping", () => {
    const output: unknown[] = [];
    class Processor {
      port = { postMessage: (data: unknown) => output.push(data), onmessage: null as (() => void) | null };
      process(_inputs: Float32Array[][]) { return true; }
    }
    let Capture: typeof Processor = Processor;
    runInNewContext(dictationWorkletSource, { Float32Array, AudioWorkletProcessor: Processor,
      registerProcessor: (_name: string, constructor: typeof Processor) => { Capture = constructor; } });
    const capture = new Capture();
    capture.process([[new Float32Array([1, -1]), new Float32Array([0, 1])]]);
    capture.port.onmessage?.();
    expect(output).toEqual([new Float32Array([0.5, 0]), "stopped"]);
    expect(capture.process([])).toBe(false);
  });
});
