/** Audio format delivered by the Even Hub SDK and used end to end. */
export const AUDIO = {
  sampleRate: 16000,
  bytesPerSample: 2,
  bytesPerSecond: 32000,
} as const;

export type AudioSource = 'glasses' | 'phone';

export interface AudioChunk {
  source: AudioSource;
  /** Capture time of the first sample, epoch milliseconds. */
  startMs: number;
  /** PCM, 16 kHz, signed 16-bit little endian, mono. */
  pcm: Uint8Array;
}

const HEADER_BYTES = 9;

export function pcmDurationMs(byteLength: number): number {
  return (byteLength / AUDIO.bytesPerSecond) * 1000;
}

export function encodeAudioChunk(chunk: AudioChunk): Uint8Array {
  const out = new Uint8Array(HEADER_BYTES + chunk.pcm.byteLength);
  const view = new DataView(out.buffer);
  view.setUint8(0, chunk.source === 'glasses' ? 0 : 1);
  view.setFloat64(1, chunk.startMs, true);
  out.set(chunk.pcm, HEADER_BYTES);
  return out;
}

export function decodeAudioChunk(frame: Uint8Array): AudioChunk | null {
  if (frame.byteLength <= HEADER_BYTES) return null;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const sourceByte = view.getUint8(0);
  if (sourceByte !== 0 && sourceByte !== 1) return null;
  const startMs = view.getFloat64(1, true);
  if (!Number.isFinite(startMs) || startMs <= 0) return null;
  const pcmLength = frame.byteLength - HEADER_BYTES;
  // Drop a trailing odd byte so samples stay aligned.
  const aligned = pcmLength - (pcmLength % AUDIO.bytesPerSample);
  if (aligned === 0) return null;
  return {
    source: sourceByte === 0 ? 'glasses' : 'phone',
    startMs,
    pcm: frame.subarray(HEADER_BYTES, HEADER_BYTES + aligned),
  };
}

/** Root mean square level of 16-bit PCM, normalised to 0..1. */
export function rmsLevel(pcm: Uint8Array): number {
  const samples = Math.floor(pcm.byteLength / 2);
  if (samples === 0) return 0;
  const view = new DataView(pcm.buffer, pcm.byteOffset, samples * 2);
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const s = view.getInt16(i * 2, true) / 32768;
    sum += s * s;
  }
  return Math.sqrt(sum / samples);
}

export interface VadOptions {
  /** Level above which a frame counts as speech. */
  threshold: number;
  /** Audio kept after the last speech frame. */
  hangoverMs: number;
  /** Audio kept from before the first speech frame. */
  prerollMs: number;
}

export const DEFAULT_VAD: VadOptions = { threshold: 0.012, hangoverMs: 1200, prerollMs: 400 };

/**
 * Energy based voice activity gate. Feed frames in capture order; it returns the frames to keep
 * (possibly including earlier frames held back as pre-roll).
 */
export class VoiceGate {
  private readonly options: VadOptions;
  private preroll: AudioChunk[] = [];
  private prerollMs = 0;
  private lastSpeechEndMs = -Infinity;

  constructor(options: VadOptions = DEFAULT_VAD) {
    this.options = options;
  }

  push(chunk: AudioChunk): AudioChunk[] {
    const durationMs = pcmDurationMs(chunk.pcm.byteLength);
    const endMs = chunk.startMs + durationMs;
    const isSpeech = rmsLevel(chunk.pcm) >= this.options.threshold;

    if (isSpeech) {
      const out = [...this.preroll, chunk];
      this.preroll = [];
      this.prerollMs = 0;
      this.lastSpeechEndMs = endMs;
      return out;
    }

    if (chunk.startMs - this.lastSpeechEndMs <= this.options.hangoverMs) {
      return [chunk];
    }

    this.preroll.push(chunk);
    this.prerollMs += durationMs;
    while (this.preroll.length > 1 && this.prerollMs > this.options.prerollMs) {
      const dropped = this.preroll.shift()!;
      this.prerollMs -= pcmDurationMs(dropped.pcm.byteLength);
    }
    return [];
  }

  reset(): void {
    this.preroll = [];
    this.prerollMs = 0;
    this.lastSpeechEndMs = -Infinity;
  }
}
