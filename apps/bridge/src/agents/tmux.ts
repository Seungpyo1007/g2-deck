import type { Run } from '../exec.ts';
import { singleLine, type InputKey, type InputTarget, type SessionInput } from './input.ts';

type TmuxTarget = Extract<InputTarget, { kind: 'tmux' }>;

const KEY_DELAY_MS = 200;

/** Sends input to tmux panes. */
export class Tmux implements SessionInput<TmuxTarget> {
  constructor(
    private readonly bin: string,
    private readonly run: Run,
    private readonly delay: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  /** Types text literally into a pane and submits it with Enter. */
  async submit(target: TmuxTarget, text: string): Promise<void> {
    const line = singleLine(text);
    if (line === '') throw new Error('Nothing to send');
    await this.exec(target, ['send-keys', '-t', target.pane, '-l', '--', line]);
    // Give the terminal UI time to take the text before the Enter key arrives.
    await this.delay(KEY_DELAY_MS);
    await this.key(target, 'Enter');
  }

  /** Sends one named key such as Enter or Escape. */
  async key(target: TmuxTarget, key: InputKey): Promise<void> {
    await this.exec(target, ['send-keys', '-t', target.pane, key]);
  }

  /** Pane ids on a server, or null when the server cannot be reached. */
  async panes(socket: string): Promise<Set<string> | null> {
    const prefix = socket ? ['-S', socket] : [];
    const result = await this.run(this.bin, [...prefix, 'list-panes', '-a', '-F', '#{pane_id}'], {
      timeoutMs: 5000,
    });
    if (result.code === 127 || result.code === 124) return null;
    // A server that has exited has no panes.
    if (result.code !== 0) return new Set();
    return new Set(result.stdout.split('\n').filter(Boolean));
  }

  private async exec(target: TmuxTarget, args: string[]): Promise<void> {
    const prefix = target.socket ? ['-S', target.socket] : [];
    const result = await this.run(this.bin, [...prefix, ...args], { timeoutMs: 5000 });
    if (result.code === 127) throw new Error('tmux is not installed');
    if (result.code !== 0) {
      throw new Error(result.stderr.trim().split('\n')[0] || `tmux exited with ${result.code}`);
    }
  }
}
