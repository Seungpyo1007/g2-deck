import { truncate, type TimelineEntry } from '@g2-deck/protocol';
import type { Run } from '../exec.ts';

export const BRIEF_MAX_CHARS = 900;

const INSTRUCTION = [
  'The input is one day of a personal journal as a timeline.',
  'Lines are "HH:MM [type] text". Type "speech" is automatic speech recognition of what was said',
  'near the wearer and contains recognition errors; the other types are activity logs.',
  'Write a summary of the day for the person who lived it, in the main language of the speech.',
  'Reply in exactly this format and nothing else:',
  '',
  'BRIEF:',
  `<plain text, at most ${BRIEF_MAX_CHARS} characters, no markdown, short lines: the most important`,
  'things that happened, decisions made, and things to follow up today>',
  '',
  'DETAILS:',
  '<markdown: a chronological summary with times, then a list of follow-ups>',
].join('\n');

export interface DaySummary {
  brief: string;
  details: string;
}

function clock(iso: string): string {
  const match = /T(\d{2}:\d{2})/.exec(iso);
  return match?.[1] ?? '--:--';
}

export function formatTimeline(entries: TimelineEntry[]): string {
  return entries.map((entry) => `${clock(entry.start)} [${entry.type}] ${entry.text}`).join('\n');
}

export function parseSummary(output: string): DaySummary {
  const text = output.trim();
  const match = /BRIEF:\s*([\s\S]*?)\n\s*DETAILS:\s*([\s\S]*)$/.exec(text);
  const brief = match?.[1]?.trim() || text;
  const details = match?.[2]?.trim() || text;
  return { brief: truncate(brief, BRIEF_MAX_CHARS), details };
}

export interface Summarizer {
  summarize(entries: TimelineEntry[]): Promise<DaySummary>;
}

/** Runs a local command that reads the timeline on stdin and prints the summary. */
export class CommandSummarizer implements Summarizer {
  constructor(
    private readonly command: string[],
    private readonly run: Run,
  ) {}

  async summarize(entries: TimelineEntry[]): Promise<DaySummary> {
    const [bin, ...args] = this.command;
    if (!bin) throw new Error('No summarizer command configured');
    const result = await this.run(bin, [...args, INSTRUCTION], {
      input: formatTimeline(entries),
      timeoutMs: 10 * 60 * 1000,
      // Lets the Claude Code hook skip runs started by the bridge itself.
      env: { G2DECK_HOOK_DISABLE: '1' },
    });
    if (result.code !== 0 || result.stdout.trim() === '') {
      throw new Error(`summarizer failed (${result.code}): ${result.stderr.trim().slice(-300)}`);
    }
    return parseSummary(result.stdout);
  }
}
