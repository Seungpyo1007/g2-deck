import { appendFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DateSchema,
  TimelineEntrySchema,
  type JournalDay,
  type TimelineEntry,
} from '@g2-deck/protocol';

/** Reads and writes the per-day journal files. */
export class Timeline {
  constructor(readonly root: string) {}

  dayDir(date: string): string {
    return join(this.root, date);
  }

  async append(date: string, entry: TimelineEntry): Promise<void> {
    await mkdir(this.dayDir(date), { recursive: true });
    await appendFile(join(this.dayDir(date), 'timeline.jsonl'), JSON.stringify(entry) + '\n');
  }

  /** Entries of a day in chronological order. Lines that do not parse are skipped. */
  async entries(date: string): Promise<TimelineEntry[]> {
    const raw = await this.readText(date, 'timeline.jsonl');
    if (raw === null) return [];
    const entries: TimelineEntry[] = [];
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue;
      try {
        const parsed = TimelineEntrySchema.safeParse(JSON.parse(line));
        if (parsed.success) entries.push(parsed.data);
      } catch {
        // A partially written line after a crash.
      }
    }
    return entries.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  }

  async day(date: string): Promise<JournalDay> {
    return {
      date,
      entries: await this.entries(date),
      summary: (await this.readText(date, 'summary.md'))?.trim() ?? null,
      brief: (await this.readText(date, 'brief.txt'))?.trim() ?? null,
    };
  }

  /** Recorded days, newest first. */
  async days(): Promise<string[]> {
    try {
      const names = await readdir(this.root);
      return names
        .filter((name) => DateSchema.safeParse(name).success)
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  async writeSummary(date: string, summary: string, brief: string): Promise<void> {
    await mkdir(this.dayDir(date), { recursive: true });
    await writeFile(join(this.dayDir(date), 'summary.md'), summary.trim() + '\n');
    await writeFile(join(this.dayDir(date), 'brief.txt'), brief.trim() + '\n');
  }

  async brief(date: string): Promise<string | null> {
    return (await this.readText(date, 'brief.txt'))?.trim() || null;
  }

  private async readText(date: string, file: string): Promise<string | null> {
    try {
      return await readFile(join(this.dayDir(date), file), 'utf8');
    } catch {
      return null;
    }
  }
}
