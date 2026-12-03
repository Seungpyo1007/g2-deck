import { describe, expect, it } from 'vitest';
import {
  CommandSchema,
  PromptListSchema,
  StateSchema,
  VoiceGate,
  decodeAudioChunk,
  emptyState,
  encodeAudioChunk,
  formatDuration,
  paginate,
  previousDate,
  rmsLevel,
  truncate,
  type AudioChunk,
} from './index.ts';

function tone(ms: number, amplitude: number, startMs: number): AudioChunk {
  const samples = Math.round((ms / 1000) * 16000);
  const pcm = new Uint8Array(samples * 2);
  const view = new DataView(pcm.buffer);
  for (let i = 0; i < samples; i++) {
    view.setInt16(i * 2, Math.round(Math.sin(i / 5) * amplitude * 32767), true);
  }
  return { source: 'glasses', startMs, pcm };
}

describe('schemas', () => {
  it('accepts the empty state', () => {
    expect(StateSchema.parse(emptyState())).toEqual(emptyState());
  });

  it('rejects unknown commands and more than six prompts', () => {
    expect(CommandSchema.safeParse({ kind: 'spotify', action: 'explode' }).success).toBe(false);
    const prompts = Array.from({ length: 7 }, (_, i) => ({ id: `${i}`, label: 'a', text: 'b' }));
    expect(PromptListSchema.safeParse(prompts).success).toBe(false);
  });
});

describe('audio frames', () => {
  it('round-trips a chunk', () => {
    const chunk = tone(100, 0.5, 1_700_000_000_123);
    const decoded = decodeAudioChunk(encodeAudioChunk({ ...chunk, source: 'phone' }));
    expect(decoded?.source).toBe('phone');
    expect(decoded?.startMs).toBe(1_700_000_000_123);
    expect(decoded?.pcm).toEqual(chunk.pcm);
  });

  it('rejects malformed frames', () => {
    expect(decodeAudioChunk(new Uint8Array(5))).toBeNull();
    const bad = encodeAudioChunk(tone(10, 0.1, 1));
    bad[0] = 7;
    expect(decodeAudioChunk(bad)).toBeNull();
  });
});

describe('VoiceGate', () => {
  it('measures level', () => {
    expect(rmsLevel(tone(100, 0, 0).pcm)).toBe(0);
    expect(rmsLevel(tone(100, 0.5, 0).pcm)).toBeGreaterThan(0.3);
  });

  it('drops silence, keeps pre-roll and hangover', () => {
    const gate = new VoiceGate({ threshold: 0.01, hangoverMs: 200, prerollMs: 200 });
    let t = 1000;
    const feed = (amplitude: number) => {
      const out = gate.push(tone(100, amplitude, t));
      t += 100;
      return out.map((c) => c.startMs);
    };
    expect(feed(0)).toEqual([]);
    expect(feed(0)).toEqual([]);
    expect(feed(0)).toEqual([]);
    // Speech releases the last 200 ms of silence before it.
    expect(feed(0.5)).toEqual([1100, 1200, 1300]);
    // Hangover: silence right after speech is kept for 200 ms.
    expect(feed(0)).toEqual([1400]);
    expect(feed(0)).toEqual([1500]);
    expect(feed(0)).toEqual([1600]);
    expect(feed(0)).toEqual([]);
  });
});

describe('text helpers', () => {
  it('truncates by character', () => {
    expect(truncate('hello', 10)).toBe('hello');
    expect(truncate('hello world', 6)).toBe('hello…');
    expect(truncate('안녕하세요', 3)).toBe('안녕…');
  });

  it('formats durations', () => {
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3725)).toBe('1:02:05');
  });

  it('computes the previous date across month boundaries', () => {
    expect(previousDate('2026-12-01')).toBe('2026-11-30');
    expect(previousDate('2027-01-01')).toBe('2026-12-31');
  });

  it('paginates at natural boundaries without losing text', () => {
    const text = 'First sentence here. Second sentence follows. Third one ends it.';
    const pages = paginate(text, 30);
    expect(pages.every((p) => Array.from(p).length <= 30)).toBe(true);
    expect(pages.join(' ').replace(/\s+/g, ' ')).toBe(text);
    expect(paginate('', 10)).toEqual(['']);
  });
});
