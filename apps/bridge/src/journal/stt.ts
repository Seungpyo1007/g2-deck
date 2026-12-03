import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import type { Run } from '../exec.ts';

export interface TranscriptPiece {
  /** Offsets inside the audio file. */
  fromMs: number;
  toMs: number;
  text: string;
}

/** Speech-to-text engine. Implementations must not modify the audio file. */
export interface Transcriber {
  /** Whether the engine can run right now (binary and model present). */
  available(): Promise<boolean>;
  transcribe(wavPath: string): Promise<TranscriptPiece[]>;
}

interface WhisperJson {
  transcription?: { offsets?: { from?: number; to?: number }; text?: string }[];
}

/** Whisper marks non-speech as bracketed tags, e.g. [BLANK_AUDIO] or (music). */
const NON_SPEECH = /^(\[[^\]]*\]|\([^)]*\)|（[^）]*）|【[^】]*】|[♪*\s]+)$/u;

export function isSpeechText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed !== '' && !NON_SPEECH.test(trimmed);
}

export function parseWhisperJson(raw: string): TranscriptPiece[] {
  const parsed = JSON.parse(raw) as WhisperJson;
  const pieces: TranscriptPiece[] = [];
  for (const item of parsed.transcription ?? []) {
    const text = (item.text ?? '').trim();
    if (!isSpeechText(text)) continue;
    pieces.push({ fromMs: item.offsets?.from ?? 0, toMs: item.offsets?.to ?? 0, text });
  }
  return pieces;
}

/** whisper.cpp command line (`whisper-cli`). */
export class WhisperCpp implements Transcriber {
  private binaryChecked: boolean | undefined;

  constructor(
    private readonly bin: string,
    private readonly model: string,
    private readonly language: string,
    private readonly run: Run,
  ) {}

  async available(): Promise<boolean> {
    if (!existsSync(this.model)) return false;
    if (this.binaryChecked === undefined) {
      const result = await this.run(this.bin, ['--help'], { timeoutMs: 10_000 });
      this.binaryChecked = result.code !== 127;
    }
    return this.binaryChecked;
  }

  async transcribe(wavPath: string): Promise<TranscriptPiece[]> {
    const outBase = wavPath.replace(/\.wav$/, '') + '.stt';
    const result = await this.run(
      this.bin,
      ['-m', this.model, '-l', this.language, '-f', wavPath, '-oj', '-of', outBase, '-np'],
      { timeoutMs: 20 * 60 * 1000 },
    );
    if (result.code !== 0) {
      throw new Error(`whisper failed (${result.code}): ${result.stderr.trim().slice(-300)}`);
    }
    const jsonPath = outBase + '.json';
    try {
      return parseWhisperJson(await readFile(jsonPath, 'utf8'));
    } finally {
      await rm(jsonPath, { force: true });
    }
  }
}
