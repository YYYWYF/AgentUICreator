import type { DictationAdapter } from "@assistant-ui/react";
import type { AgentUILocaleMessages } from "./locale.js";
import { DictationPCM, dictationWorkletSource } from "./dictation-pcm.js";

type Messages = AgentUILocaleMessages["serviceAdapters"];
function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function startStreamingDictation(url: string, messages: Messages, onError?: (error: Error) => void): DictationAdapter.Session {
  const starts = new Set<() => void>();
  const speeches = new Set<(result: DictationAdapter.Result) => void>();
  const ends = new Set<(result: DictationAdapter.Result) => void>();
  const sentences = new Map<number, { text: string; final: boolean }>();
  const frames: ArrayBuffer[] = [];
  let media: MediaStream | undefined;
  let context: AudioContext | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let capture: AudioWorkletNode | undefined;
  let socket: WebSocket | undefined;
  let pcm: DictationPCM | undefined;
  let started = false;
  let stopping = false;
  let captured = false;
  let stopSent = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pump: ReturnType<typeof setInterval> | undefined;
  let resolveStopped: () => void = () => {};
  const stopped = new Promise<void>(resolve => { resolveStopped = resolve; });
  const ended = () => session.status.type === "ended";
  const transcript = () => [...sentences].sort(([a], [b]) => a - b).map(([, sentence]) => sentence.text).join("\n");
  const releaseAudio = () => {
    if (capture) { capture.port.onmessage = null; capture.port.close(); capture.disconnect(); capture = undefined; }
    source?.disconnect(); source = undefined;
    media?.getTracks().forEach(track => track.stop()); media = undefined;
    if (context) { void context.close().catch(() => {}); context = undefined; }
  };
  const finish = (reason: "stopped" | "cancelled" | "error", error?: Error) => {
    if (ended()) return;
    session.status = { type: "ended", reason, ...(error ? { error } : {}) };
    clearTimeout(timer); clearInterval(pump); frames.length = 0; releaseAudio();
    const result = { transcript: transcript(), isFinal: true };
    try {
      if (reason !== "cancelled") for (const listener of speeches) listener(result);
    } finally {
      try { for (const listener of ends) listener(result); }
      finally { resolveStopped(); }
    }
  };
  const fail = (cause: unknown, message = messages.dictationFailed) => {
    if (ended()) return;
    const error = new Error(message, { cause });
    socket?.close();
    try { onError?.(error); } finally { finish("error", error); }
  };
  const timeout = (milliseconds: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => fail(undefined, messages.dictationTimeout), milliseconds);
  };
  const drain = () => {
    if (!started || ended() || socket?.readyState !== WebSocket.OPEN || stopSent) return;
    try {
      if (socket.bufferedAmount > 160000) { fail(undefined, messages.dictationBacklog); return; }
      const frame = frames.shift();
      if (frame) socket.send(frame);
      if (stopping && captured && !frames.length) {
        socket.send(JSON.stringify({ action: "Stop" }));
        stopSent = true; clearInterval(pump); timeout(10000);
      }
    } catch (error) { fail(error); }
  };
  const subscribe = <T,>(listeners: Set<T>, listener: T) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const session: DictationAdapter.Session = {
    status: { type: "starting" },
    stop() {
      if (!ended() && !stopping) {
        stopping = true;
        if (!started) { socket?.close(); finish("stopped"); }
        else { timeout(1000); capture?.port.postMessage("stop"); }
      }
      return stopped;
    },
    cancel() { if (!ended()) { socket?.close(); finish("cancelled"); } },
    onSpeechStart: listener => subscribe(starts, listener),
    onSpeech: listener => subscribe(speeches, listener),
    onSpeechEnd: listener => subscribe(ends, listener),
  };
  void (async () => {
    try {
      if (!globalThis.navigator?.mediaDevices?.getUserMedia || typeof AudioContext === "undefined" || typeof AudioWorkletNode === "undefined" || typeof WebSocket === "undefined") {
        throw new Error(messages.recordingUnavailable);
      }
      try { context = new AudioContext({ sampleRate: 16000 }); }
      catch (error) {
        if (!(error instanceof DOMException) || error.name !== "NotSupportedError") throw error;
        context = new AudioContext();
      }
      const audio = context;
      // Resume from the user gesture, before waiting for microphone permission.
      const resumed = audio.resume();
      void resumed.catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, sampleRate: 16000 } });
      if (ended()) { stream.getTracks().forEach(track => track.stop()); return; }
      media = stream;
      await resumed;
      if (ended()) return;
      const moduleUrl = URL.createObjectURL(new Blob([dictationWorkletSource], { type: "text/javascript" }));
      try { await audio.audioWorklet.addModule(moduleUrl); }
      finally { URL.revokeObjectURL(moduleUrl); }
      if (ended()) return;
      capture = new AudioWorkletNode(audio, "agent-ui-dictation-capture", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      capture.onprocessorerror = error => fail(error);
      pcm = new DictationPCM(audio.sampleRate, frame => {
        frames.push(frame);
        if (frames.length > 50) fail(undefined, messages.dictationBacklog);
      });
      capture.port.onmessage = (event: MessageEvent<unknown>) => {
        if (ended() || !started || captured) return;
        if (event.data instanceof Float32Array) pcm?.push(event.data);
        else if (event.data === "stopped" && stopping) {
          pcm?.flush(); captured = true; releaseAudio(); timeout(10000);
        }
      };
      source = audio.createMediaStreamSource(stream);
      socket = new WebSocket(url);
      socket.binaryType = "arraybuffer";
      timeout(15000);
      socket.onopen = () => {
        if (ended()) return;
        try { socket?.send(JSON.stringify({ action: "Start", filename: crypto.randomUUID(), convert: false })); timeout(15000); }
        catch (error) { fail(error); }
      };
      socket.onerror = event => fail(event);
      socket.onclose = event => {
        if (ended()) { clearTimeout(timer); return; }
        fail(event, `${messages.dictationDisconnected} (${event.code})`);
      };
      socket.onmessage = (event: MessageEvent<unknown>) => {
        if (ended()) return;
        try {
          const message = typeof event.data === "string" ? record(JSON.parse(event.data) as unknown) : undefined;
          if (!message || typeof message.action !== "string") throw new Error(messages.invalidResponse);
          const payload = record(message.payload);
          switch (message.action) {
            case "TranscribeStarted":
              if (started) return;
              started = true; clearTimeout(timer); session.status = { type: "running" };
              source!.connect(capture!); capture!.connect(audio.destination);
              pump = setInterval(drain, 100);
              for (const listener of starts) listener();
              break;
            case "ResultUpdated":
            case "EndOfSentence": {
              const index = payload?.sentence_index;
              if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 || typeof payload?.text !== "string") throw new Error(messages.invalidResponse);
              if (sentences.get(index)?.final) return;
              sentences.set(index, { text: payload.text, final: message.action === "EndOfSentence" });
              // assistant-ui appends final results. Publish the whole recording as interim
              // until completion so repeated hypotheses and sentences never duplicate text.
              for (const listener of speeches) listener({ transcript: transcript(), isFinal: false });
              break;
            }
            case "TranscribeCompleted":
              finish("stopped");
              // Let the server close normally. Bound cleanup if a broken server never closes.
              timer = setTimeout(() => socket?.close(), 5000);
              break;
            case "TaskFailed": {
              const code = payload?.status_code;
              const labels: Record<number, string> = {
                400: messages.dictationInvalidStart, 503: messages.dictationUnavailable,
                504: messages.dictationIdle, 507: messages.dictationBusy, 509: messages.dictationUnauthorized,
              };
              fail(message, `${typeof code === "number" ? labels[code] ?? messages.dictationFailed : messages.dictationFailed}${typeof code === "number" ? ` (${code})` : ""}`);
              break;
            }
          }
        } catch (error) { fail(error); }
      };
    } catch (error) { fail(error); }
  })();
  return session;
}
