import type { CommandResult, Prompt } from '@g2-deck/protocol';
import type { Store } from '../store.ts';
import { HookPayloadSchema, SessionTracker, type SessionRecord } from './sessions.ts';
import type { Tmux } from './tmux.ts';

const PRUNE_MS = 30_000;

export interface ClaudeServiceOptions {
  onNote?: (text: string, at: number) => void;
  now?: () => number;
}

/** Connects hook events, the session tracker and tmux input to the store. */
export class ClaudeService {
  readonly tracker = new SessionTracker();
  private timer: NodeJS.Timeout | undefined;
  private readonly now: () => number;

  constructor(
    private readonly store: Store,
    private readonly tmux: Tmux,
    private readonly options: ClaudeServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  start(): void {
    this.timer = setInterval(() => void this.prune(), PRUNE_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Handles a hook event. Returns an error message, or null. */
  handleHook(body: unknown): string | null {
    const parsed = HookPayloadSchema.safeParse(body);
    if (!parsed.success) return 'invalid hook payload';
    const now = this.now();
    const note = this.tracker.apply(parsed.data, now);
    if (note) this.options.onNote?.(note.text, now);
    this.publish();
    return null;
  }

  async sendPrompt(prompt: Prompt, sessionId: string | undefined): Promise<CommandResult> {
    const session = sessionId ? this.tracker.get(sessionId) : this.tracker.defaultTarget();
    const problem = this.inputProblem(session);
    if (problem) return { ok: false, message: problem };
    try {
      await this.tmux.submit(session!.tmux!, prompt.text);
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'tmux error' };
    }
    this.tracker.mark(session!.id, 'working', prompt.text, this.now());
    this.publish();
    return { ok: true, message: `Sent to ${session!.project}` };
  }

  async respond(sessionId: string, decision: 'approve' | 'deny'): Promise<CommandResult> {
    const session = this.tracker.get(sessionId);
    const problem = this.inputProblem(session);
    if (problem) return { ok: false, message: problem };
    if (session!.status !== 'waiting') return { ok: false, message: 'Nothing to answer' };
    try {
      // The permission dialog opens with "Yes" selected; Escape declines.
      await this.tmux.key(session!.tmux!, decision === 'approve' ? 'Enter' : 'Escape');
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'tmux error' };
    }
    const approved = decision === 'approve';
    this.tracker.mark(
      sessionId,
      approved ? 'working' : 'idle',
      approved ? 'Approved' : 'Denied',
      this.now(),
    );
    this.publish();
    return { ok: true, message: approved ? 'Approved' : 'Denied' };
  }

  private inputProblem(session: SessionRecord | undefined): string | null {
    if (!session) return 'No Claude session';
    if (!session.tmux) return `${session.project} is not running in tmux`;
    return null;
  }

  private async prune(): Promise<void> {
    const live = new Map<string, Set<string>>();
    for (const socket of this.tracker.sockets()) {
      const panes = await this.tmux.panes(socket);
      if (panes) live.set(socket, panes);
    }
    if (this.tracker.prune(live, this.now())) this.publish();
  }

  private publish(): void {
    this.store.update((state) => (state.sessions = this.tracker.snapshot()));
  }
}
