import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  localDate,
  localIso,
  pcmDurationMs,
  previousDate,
  type AudioChunk,
  type AudioSource,
  type TimelineType,
} from '@g2-deck/protocol';
import type { Run } from '../exec.ts';
import type { Store } from '../store.ts';
import {
  Segmenter,
  concatPcm,
  segmentDurationMs,
  toWav,
  wallTimeAt,
  type Segment,
  type TimeMark,
} from './segmenter.ts';
import type { Transcriber } from './stt.ts';
import type { Summarizer } from './summary.ts';
import type { Timeline } from './timeline.ts';

const TICK_MS = 5000;
const RETRY_MS = 10 * 60 * 1000;
const MIN_SEGMENT_MS = 1000;
const MAX_ATTEMPTS = 3;

interface PendingMeta {
  source: AudioSource;
  startMs: number;
  durationMs: number;
  marks: TimeMark[];
}

interface Job {
  date: string;
  /** File name without extension, e.g. 093000. */
  name: string;
  attempts: number;
}

export interface JournalOptions {
  ffmpegBin: string;
  summaryHour: number;
  run: Run;
  now?: () => number;
}

function clockName(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** Receives audio, archives it, transcribes it into the daily timeline and summarises days. */
export class JournalService {
  private readonly segmenter = new Segmenter();
  private readonly queue: Job[] = [];
  private readonly now: () => number;
  private working = false;
  private blockedUntil = 0;
  private timer: NodeJS.Timeout | undefined;
  private lastSummaryCheck = 0;
  private summaryAttempts = new Map<string, number>();
  private speech = { date: '', seconds: 0 };
  private dirty = false;

  constructor(
    private readonly store: Store,
    private readonly timeline: Timeline,
    private readonly transcriber: Transcriber,
    private readonly summarizer: Summarizer,
    private readonly options: JournalOptions,
  ) {
    this.now = options.now ?? Date.now;
  }

  async start(): Promise<void> {
    await this.recover();
    await this.loadTodaySpeech();
    await this.refreshBrief();
    this.publish();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.work();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    const open = this.segmenter.flush();
    if (open) await this.persist(open);
  }

  /** Accepts one audio chunk from the phone. */
  ingest(chunk: AudioChunk): void {
    if (this.store.state.journal.paused) return;
    const now = this.now();
    for (const segment of this.segmenter.push(chunk, now)) void this.persist(segment);

    const today = localDate(now);
    if (this.speech.date !== today) this.speech = { date: today, seconds: 0 };
    if (localDate(chunk.startMs) === today) {
      this.speech.seconds += pcmDurationMs(chunk.pcm.byteLength) / 1000;
    }
    this.store.state.journal.lastAudioAt = now;
    // Chunks arrive several times a second; the snapshot is published from tick().
    this.dirty = true;
  }

  async setPaused(paused: boolean): Promise<void> {
    this.store.update((state) => (state.journal.paused = paused));
    if (paused) {
      const open = this.segmenter.flush();
      if (open) await this.persist(open);
    }
  }

  /** Adds a non-speech entry to the timeline. */
  async note(
    type: TimelineType,
    text: string,
    startMs: number,
    endMs: number = startMs,
  ): Promise<void> {
    try {
      await this.timeline.append(localDate(startMs), {
        start: localIso(startMs),
        end: localIso(endMs),
        type,
        text,
      });
    } catch (error) {
      console.warn('[journal] could not write note:', error);
    }
  }

  /** Summarises a day now. Returns an error message, or null. */
  async summarize(date: string): Promise<string | null> {
    const entries = await this.timeline.entries(date);
    if (entries.length === 0) return 'Nothing recorded on that day';
    try {
      const summary = await this.summarizer.summarize(entries);
      await this.timeline.writeSummary(date, summary.details, summary.brief);
    } catch (error) {
      return error instanceof Error ? error.message : 'Summary failed';
    }
    await this.refreshBrief();
    this.publish();
    return null;
  }

  async tick(): Promise<void> {
    const now = this.now();
    const idle = this.segmenter.flushIdle(now);
    if (idle) await this.persist(idle);
    if (this.dirty) this.publish();
    if (now >= this.blockedUntil) void this.work();
    if (now - this.lastSummaryCheck >= RETRY_MS) {
      this.lastSummaryCheck = now;
      await this.summarizeYesterdayIfDue();
    }
  }

  private async persist(segment: Segment): Promise<void> {
    const durationMs = segmentDurationMs(segment);
    if (durationMs < MIN_SEGMENT_MS) return;
    try {
      const dir = this.timeline.dayDir(segment.date);
      await mkdir(join(dir, 'audio'), { recursive: true });
      await mkdir(join(dir, 'pending'), { recursive: true });
      let name = clockName(segment.startMs);
      for (let n = 2; this.taken(dir, name); n++) name = `${clockName(segment.startMs)}-${n}`;
      const meta: PendingMeta = {
        source: segment.source,
        startMs: segment.startMs,
        durationMs,
        marks: segment.marks,
      };
      await writeFile(join(dir, 'audio', `${name}.wav`), toWav(concatPcm(segment)));
      await writeFile(join(dir, 'pending', `${name}.json`), JSON.stringify(meta));
      this.queue.push({ date: segment.date, name, attempts: 0 });
      this.publish();
      void this.work();
    } catch (error) {
      console.error('[journal] could not store segment:', error);
    }
  }

  private taken(dir: string, name: string): boolean {
    return ['wav', 'opus'].some((ext) => existsSync(join(dir, 'audio', `${name}.${ext}`)));
  }

  /** Processes queued segments one at a time. */
  private async work(): Promise<void> {
    if (this.working || this.queue.length === 0 || this.now() < this.blockedUntil) return;
    this.working = true;
    try {
      if (!(await this.transcriber.available())) {
        console.warn('[journal] speech-to-text is not available; audio is kept and retried later');
        this.blockedUntil = this.now() + RETRY_MS;
        return;
      }
      while (this.queue.length > 0) {
        const job = this.queue[0]!;
        try {
          await this.process(job);
          this.queue.shift();
        } catch (error) {
          console.warn(
            `[journal] ${job.date}/${job.name}:`,
            error instanceof Error ? error.message : error,
          );
          job.attempts += 1;
          if (job.attempts >= MAX_ATTEMPTS) {
            // Keep the audio but stop retrying this segment.
            const pending = join(this.timeline.dayDir(job.date), 'pending', `${job.name}.json`);
            await rename(pending, pending.replace(/\.json$/, '.failed')).catch(() => undefined);
            this.queue.shift();
          } else {
            this.blockedUntil = this.now() + RETRY_MS;
            return;
          }
        }
        this.publish();
      }
    } finally {
      this.working = false;
    }
  }

  private async process(job: Job): Promise<void> {
    const dir = this.timeline.dayDir(job.date);
    const wav = join(dir, 'audio', `${job.name}.wav`);
    const pending = join(dir, 'pending', `${job.name}.json`);
    const meta = JSON.parse(await readFile(pending, 'utf8')) as PendingMeta;

    const pieces = await this.transcriber.transcribe(wav);
    const audio = (await this.encode(wav)) ? `audio/${job.name}.opus` : `audio/${job.name}.wav`;
    for (const piece of pieces) {
      await this.timeline.append(job.date, {
        start: localIso(wallTimeAt(meta.marks, piece.fromMs)),
        end: localIso(wallTimeAt(meta.marks, piece.toMs)),
        type: 'speech',
        text: piece.text,
        source: meta.source,
        audio,
        offsetMs: piece.fromMs,
      });
    }
    await rm(pending, { force: true });
  }

  /** Compresses the archive copy. The WAV is kept when ffmpeg is missing or fails. */
  private async encode(wav: string): Promise<boolean> {
    const opus = wav.replace(/\.wav$/, '.opus');
    const result = await this.options.run(
      this.options.ffmpegBin,
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        wav,
        '-c:a',
        'libopus',
        '-b:a',
        '24k',
        '-application',
        'voip',
        opus,
      ],
      { timeoutMs: 5 * 60 * 1000 },
    );
    if (result.code !== 0 || !existsSync(opus)) {
      await rm(opus, { force: true });
      return false;
    }
    await rm(wav, { force: true });
    return true;
  }

  /** Re-queues segments that were stored but not transcribed before the last shutdown. */
  private async recover(): Promise<void> {
    for (const date of (await this.timeline.days()).reverse()) {
      let names: string[];
      try {
        names = await readdir(join(this.timeline.dayDir(date), 'pending'));
      } catch {
        continue;
      }
      for (const file of names.filter((name) => name.endsWith('.json')).sort()) {
        this.queue.push({ date, name: file.replace(/\.json$/, ''), attempts: 0 });
      }
    }
  }

  private async loadTodaySpeech(): Promise<void> {
    const today = localDate(this.now());
    const entries = await this.timeline.entries(today);
    const seconds = entries
      .filter((entry) => entry.type === 'speech')
      .reduce((sum, entry) => sum + (Date.parse(entry.end) - Date.parse(entry.start)) / 1000, 0);
    this.speech = { date: today, seconds: Math.max(0, seconds) };
  }

  private async summarizeYesterdayIfDue(): Promise<void> {
    const now = this.now();
    if (new Date(now).getHours() < this.options.summaryHour) return;
    const yesterday = previousDate(localDate(now));
    if (this.queue.some((job) => job.date === yesterday)) return;
    if ((await this.timeline.brief(yesterday)) !== null) return;
    const attempts = this.summaryAttempts.get(yesterday) ?? 0;
    if (attempts >= MAX_ATTEMPTS) return;
    if ((await this.timeline.entries(yesterday)).length === 0) return;
    this.summaryAttempts.set(yesterday, attempts + 1);
    const error = await this.summarize(yesterday);
    if (error) console.warn(`[journal] summary for ${yesterday} failed: ${error}`);
    else console.log(`[journal] summarised ${yesterday}`);
  }

  /** Publishes the newest finished day that has a brief. */
  private async refreshBrief(): Promise<void> {
    const today = localDate(this.now());
    for (const date of await this.timeline.days()) {
      if (date >= today) continue;
      const text = await this.timeline.brief(date);
      if (text) {
        this.store.state.journal.brief = { date, text };
        return;
      }
    }
    this.store.state.journal.brief = null;
  }

  private publish(): void {
    this.dirty = false;
    const today = localDate(this.now());
    this.store.update((state) => {
      state.journal.pending = this.queue.length;
      state.journal.todaySpeechSec =
        this.speech.date === today ? Math.round(this.speech.seconds) : 0;
    });
  }
}
