import {
  AUDIO,
  localDate,
  pcmDurationMs,
  type AudioChunk,
  type AudioSource,
} from '@g2-deck/protocol';

/** Maps a position in the stored audio to the wall-clock time it was captured. */
export interface TimeMark {
  offsetMs: number;
  wallMs: number;
}

export interface Segment {
  source: AudioSource;
  /** Capture time of the first sample. */
  startMs: number;
  /** Local date of the first sample. */
  date: string;
  pcm: Uint8Array[];
  bytes: number;
  marks: TimeMark[];
}

export interface SegmenterOptions {
  maxDurationMs: number;
  /** A segment is closed when no chunk has arrived for this long. */
  idleMs: number;
  /** Jumps in capture time larger than this start a new time mark. */
  gapToleranceMs: number;
}

export const DEFAULT_SEGMENTER: SegmenterOptions = {
  maxDurationMs: 5 * 60 * 1000,
  idleMs: 30_000,
  gapToleranceMs: 250,
};

export function segmentDurationMs(segment: Pick<Segment, 'bytes'>): number {
  return pcmDurationMs(segment.bytes);
}

/** Wall-clock time of a position in the audio, using the marks recorded while capturing. */
export function wallTimeAt(marks: TimeMark[], offsetMs: number): number {
  let mark = marks[0];
  if (!mark) return 0;
  for (const candidate of marks) {
    if (candidate.offsetMs <= offsetMs) mark = candidate;
    else break;
  }
  return mark.wallMs + (offsetMs - mark.offsetMs);
}

/**
 * Groups incoming speech chunks into segments. Silence is already removed on the phone, so the
 * audio is not continuous; marks keep the relation between audio offset and real time.
 */
export class Segmenter {
  private current: Segment | undefined;
  private expectedNextMs = 0;
  private lastArrivalMs = 0;

  constructor(private readonly options: SegmenterOptions = DEFAULT_SEGMENTER) {}

  /** Adds a chunk. Returns segments that were closed as a result. */
  push(chunk: AudioChunk, arrivalMs: number): Segment[] {
    const closed: Segment[] = [];
    const date = localDate(chunk.startMs);
    const current = this.current;
    if (
      current &&
      (current.source !== chunk.source ||
        current.date !== date ||
        // A chunk from before the open segment belongs to a replayed backlog.
        chunk.startMs < current.startMs ||
        segmentDurationMs(current) >= this.options.maxDurationMs)
    ) {
      closed.push(current);
      this.current = undefined;
    }

    let segment = this.current;
    if (!segment) {
      segment = {
        source: chunk.source,
        startMs: chunk.startMs,
        date,
        pcm: [],
        bytes: 0,
        marks: [],
      };
      this.current = segment;
    }

    const offsetMs = segmentDurationMs(segment);
    const continuous =
      segment.marks.length > 0 &&
      Math.abs(chunk.startMs - this.expectedNextMs) <= this.options.gapToleranceMs;
    if (!continuous) segment.marks.push({ offsetMs, wallMs: chunk.startMs });

    segment.pcm.push(chunk.pcm);
    segment.bytes += chunk.pcm.byteLength;
    this.expectedNextMs = chunk.startMs + pcmDurationMs(chunk.pcm.byteLength);
    this.lastArrivalMs = arrivalMs;
    return closed;
  }

  /** Closes the open segment when nothing has arrived for a while. */
  flushIdle(nowMs: number): Segment | null {
    if (!this.current || nowMs - this.lastArrivalMs < this.options.idleMs) return null;
    return this.flush();
  }

  /** Closes the open segment unconditionally. */
  flush(): Segment | null {
    const segment = this.current ?? null;
    this.current = undefined;
    return segment;
  }
}

export function concatPcm(segment: Segment): Uint8Array {
  const out = new Uint8Array(segment.bytes);
  let offset = 0;
  for (const part of segment.pcm) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

/** A complete WAV file for 16 kHz mono 16-bit PCM. */
export function toWav(pcm: Uint8Array): Uint8Array {
  const header = new DataView(new ArrayBuffer(44));
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) header.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  header.setUint32(4, 36 + pcm.byteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 1, true); // mono
  header.setUint32(24, AUDIO.sampleRate, true);
  header.setUint32(28, AUDIO.bytesPerSecond, true);
  header.setUint16(32, AUDIO.bytesPerSample, true);
  header.setUint16(34, 16, true);
  writeAscii(36, 'data');
  header.setUint32(40, pcm.byteLength, true);
  const out = new Uint8Array(44 + pcm.byteLength);
  out.set(new Uint8Array(header.buffer), 0);
  out.set(pcm, 44);
  return out;
}
