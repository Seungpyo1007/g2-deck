import {
  AUDIO,
  VoiceGate,
  pcmDurationMs,
  type AudioChunk,
  type AudioSource,
} from '@g2-deck/protocol';

/** Length of the blocks the voice gate decides on. */
const BLOCK_BYTES = AUDIO.bytesPerSecond / 5;
/** Kept audio is sent in pieces of about this length. */
const SEND_MS = 600;
const RESYNC_MS = 500;

/**
 * Turns the SDK's small PCM packets into timestamped chunks of speech: packets are joined into
 * fixed blocks, silent blocks are dropped by the voice gate, and neighbouring blocks are merged.
 */
export class Framer {
  private readonly gate = new VoiceGate();
  private partial = new Uint8Array(0);
  /** Capture time of the first byte in `partial`. */
  private partialStartMs = 0;
  private source: AudioSource = 'glasses';
  private out: AudioChunk | null = null;
  private anchored = false;

  /** Adds a packet that finished arriving at `nowMs`. Returns chunks ready to send. */
  push(pcm: Uint8Array, source: AudioSource, nowMs: number): AudioChunk[] {
    const ready: AudioChunk[] = [];
    if (source !== this.source) {
      ready.push(...this.flush());
      this.source = source;
    }

    // Packets carry no timestamps. Time runs on the sample count and is re-anchored to the clock
    // when the two drift apart, e.g. after capture was interrupted.
    const expectedEnd =
      this.partialStartMs + pcmDurationMs(this.partial.byteLength + pcm.byteLength);
    if (!this.anchored || Math.abs(nowMs - expectedEnd) > RESYNC_MS) {
      ready.push(...this.flush());
      this.partialStartMs = nowMs - pcmDurationMs(pcm.byteLength);
      this.anchored = true;
    }

    const joined = new Uint8Array(this.partial.byteLength + pcm.byteLength);
    joined.set(this.partial, 0);
    joined.set(pcm, this.partial.byteLength);

    let offset = 0;
    while (joined.byteLength - offset >= BLOCK_BYTES) {
      const block: AudioChunk = {
        source,
        startMs: this.partialStartMs + pcmDurationMs(offset),
        pcm: joined.slice(offset, offset + BLOCK_BYTES),
      };
      offset += BLOCK_BYTES;
      for (const kept of this.gate.push(block)) this.collect(kept, ready);
    }
    this.partialStartMs += pcmDurationMs(offset);
    this.partial = joined.slice(offset);
    return ready;
  }

  /** Returns what is held back and forgets the stream position, e.g. when capture stops. */
  flush(): AudioChunk[] {
    const ready: AudioChunk[] = [];
    if (this.out) ready.push(this.out);
    this.out = null;
    this.partial = new Uint8Array(0);
    this.anchored = false;
    this.gate.reset();
    return ready;
  }

  private collect(chunk: AudioChunk, ready: AudioChunk[]): void {
    const out = this.out;
    const contiguous =
      out !== null &&
      out.source === chunk.source &&
      Math.abs(out.startMs + pcmDurationMs(out.pcm.byteLength) - chunk.startMs) < 5;
    if (out && contiguous) {
      const merged = new Uint8Array(out.pcm.byteLength + chunk.pcm.byteLength);
      merged.set(out.pcm, 0);
      merged.set(chunk.pcm, out.pcm.byteLength);
      out.pcm = merged;
    } else {
      if (out) ready.push(out);
      this.out = { ...chunk };
    }
    if (this.out && pcmDurationMs(this.out.pcm.byteLength) >= SEND_MS) {
      ready.push(this.out);
      this.out = null;
    }
  }
}
