/** Streaming box-filter resampling; state survives AudioWorklet message boundaries. */
export class DictationPCM {
  private readonly ratio: number;
  private weight = 0;
  private sum = 0;
  private frame = new ArrayBuffer(3200);
  private offset = 0;

  constructor(sampleRate: number, private readonly emit: (frame: ArrayBuffer) => void) {
    if (!Number.isFinite(sampleRate) || sampleRate < 16000) throw new RangeError(String(sampleRate));
    this.ratio = sampleRate / 16000;
  }

  push(samples: Float32Array) {
    for (const value of samples) {
      let remaining = 1;
      while (remaining > 1e-9) {
        const part = Math.min(remaining, this.ratio - this.weight);
        this.sum += value * part;
        this.weight += part;
        remaining -= part;
        if (this.weight >= this.ratio - 1e-9) {
          this.write(this.sum / this.ratio);
          this.sum = 0;
          this.weight = 0;
        }
      }
    }
  }

  private write(value: number) {
    const clamped = Math.max(-1, Math.min(1, value));
    new DataView(this.frame).setInt16(this.offset, Math.round(clamped * (clamped < 0 ? 32768 : 32767)), true);
    this.offset += 2;
    if (this.offset === 3200) {
      this.emit(this.frame);
      this.frame = new ArrayBuffer(3200);
      this.offset = 0;
    }
  }

  flush() {
    if (this.weight) { this.write(this.sum / this.weight); this.weight = 0; this.sum = 0; }
    // Keep the protocol's fixed frame size; only the final partial frame is zero padded.
    if (this.offset) { this.emit(this.frame); this.frame = new ArrayBuffer(3200); this.offset = 0; }
  }
}

// Loaded through a Blob URL so installed packages need no bundler-specific worker URL handling.
export const dictationWorkletSource = `
class DictationCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(1024);
    this.offset = 0;
    this.stopped = false;
    this.port.onmessage = () => {
      this.stopped = true;
      if (this.offset) this.port.postMessage(this.samples.slice(0, this.offset));
      this.port.postMessage('stopped');
    };
  }
  process(inputs) {
    if (this.stopped) return false;
    const channels = inputs[0];
    if (!channels || !channels.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let value = 0;
      for (const channel of channels) value += channel[i];
      this.samples[this.offset++] = value / channels.length;
      if (this.offset === this.samples.length) {
        this.port.postMessage(this.samples, [this.samples.buffer]);
        this.samples = new Float32Array(1024);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('agent-ui-dictation-capture', DictationCapture);
`;
