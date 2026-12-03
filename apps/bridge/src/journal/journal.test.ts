import { describe, expect, it } from 'vitest';
import type { AudioChunk } from '@g2-deck/protocol';
import { Segmenter, concatPcm, segmentDurationMs, toWav, wallTimeAt } from './segmenter.ts';
import { isSpeechText, parseWhisperJson } from './stt.ts';
import { formatTimeline, parseSummary } from './summary.ts';

const T0 = new Date(2026, 11, 4, 9, 30, 0).getTime();

function chunk(startMs: number, ms: number, source: AudioChunk['source'] = 'glasses'): AudioChunk {
  return { source, startMs, pcm: new Uint8Array((ms / 1000) * 32000).fill(1) };
}

describe('Segmenter', () => {
  it('records a time mark at every jump in capture time', () => {
    const segmenter = new Segmenter();
    segmenter.push(chunk(T0, 500), T0);
    segmenter.push(chunk(T0 + 500, 500), T0);
    // 60 seconds of silence were skipped on the phone.
    segmenter.push(chunk(T0 + 61_000, 500), T0);
    const segment = segmenter.flush()!;
    expect(segmentDurationMs(segment)).toBe(1500);
    expect(segment.marks).toEqual([
      { offsetMs: 0, wallMs: T0 },
      { offsetMs: 1000, wallMs: T0 + 61_000 },
    ]);
    expect(wallTimeAt(segment.marks, 700)).toBe(T0 + 700);
    expect(wallTimeAt(segment.marks, 1200)).toBe(T0 + 61_200);
    expect(concatPcm(segment).byteLength).toBe(48_000);
  });

  it('closes on source change, day change, length and idleness', () => {
    const segmenter = new Segmenter({ maxDurationMs: 1000, idleMs: 30_000, gapToleranceMs: 250 });
    expect(segmenter.push(chunk(T0, 500), T0)).toHaveLength(0);
    expect(segmenter.push(chunk(T0 + 500, 500, 'phone'), T0)).toHaveLength(1);
    expect(segmenter.push(chunk(T0 + 1000, 1000, 'phone'), T0)).toHaveLength(0);
    // The open phone segment is now 1.5 s long, over the limit.
    expect(segmenter.push(chunk(T0 + 2000, 100, 'phone'), T0)).toHaveLength(1);
    const nextDay = T0 + 24 * 3600 * 1000;
    expect(segmenter.push(chunk(nextDay, 100, 'phone'), nextDay)[0]?.date).toBe('2026-12-04');
    expect(segmenter.flushIdle(nextDay + 10_000)).toBeNull();
    expect(segmenter.flushIdle(nextDay + 30_000)?.date).toBe('2026-12-05');
    expect(segmenter.flush()).toBeNull();
  });
});

describe('toWav', () => {
  it('writes a 44 byte header describing 16 kHz mono 16-bit audio', () => {
    const wav = toWav(new Uint8Array(3200));
    const view = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe('RIFF');
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(40, true)).toBe(3200);
    expect(wav.byteLength).toBe(3244);
  });
});

describe('whisper output', () => {
  it('keeps speech and drops non-speech tags', () => {
    expect(isSpeechText('[BLANK_AUDIO]')).toBe(false);
    expect(isSpeechText(' (music) ')).toBe(false);
    expect(isSpeechText('♪♪')).toBe(false);
    expect(isSpeechText('(laughs) okay, let us go')).toBe(true);
    expect(isSpeechText('회의는 세 시에 해요')).toBe(true);
    const pieces = parseWhisperJson(
      JSON.stringify({
        transcription: [
          { offsets: { from: 0, to: 2000 }, text: ' Hello there.' },
          { offsets: { from: 2000, to: 4000 }, text: ' [BLANK_AUDIO]' },
        ],
      }),
    );
    expect(pieces).toEqual([{ fromMs: 0, toMs: 2000, text: 'Hello there.' }]);
  });
});

describe('summary', () => {
  it('formats the timeline for the summarizer', () => {
    const text = formatTimeline([
      {
        start: '2026-12-04T09:30:12.000+09:00',
        end: '2026-12-04T09:30:15.000+09:00',
        type: 'speech',
        text: 'hi',
      },
    ]);
    expect(text).toBe('09:30 [speech] hi');
  });

  it('splits brief and details, falling back to the whole output', () => {
    expect(parseSummary('BRIEF:\nShort.\n\nDETAILS:\n## Day\n- a')).toEqual({
      brief: 'Short.',
      details: '## Day\n- a',
    });
    expect(parseSummary('just text')).toEqual({ brief: 'just text', details: 'just text' });
    expect(Array.from(parseSummary('x'.repeat(2000)).brief).length).toBe(900);
  });
});
