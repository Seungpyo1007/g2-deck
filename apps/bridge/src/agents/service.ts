import type { CommandResult, Prompt } from '@g2-deck/protocol';
import type { Store } from '../store.ts';
import type { SessionInput, SessionRecord, SessionSource } from './input.ts';
import type { OrcaSource } from './orca.ts';
import { HookPayloadSchema, type SessionTracker } from './sessions.ts';
import type { Tmux } from './tmux.ts';

const PRUNE_MS = 30_000;
const ORCA_POLL_MS = 3000;

/** The two ways sessions are discovered. */
export type AgentBackend =
  { kind: 'hooks'; tracker: SessionTracker; tmux: Tmux } | { kind: 'orca'; source: OrcaSource };

export interface AgentServiceOptions {
  onNote?: (text: string, at: number) => void;
  now?: () => number;
}

/** Publishes agent sessions to the store and sends prompts and answers to them. */
export class AgentService {
  private readonly source: SessionSource;
  private timer: NodeJS.Timeout | undefined;
  private polling = false;
  private readonly now: () => number;

  constructor(
    private readonly store: Store,
    private readonly backend: AgentBackend,
    private readonly input: SessionInput,
    private readonly options: AgentServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.source = backend.kind === 'orca' ? backend.source : backend.tracker;
  }

  start(): void {
    if (this.backend.kind === 'orca') {
      void this.pollOrca();
      this.timer = setInterval(() => void this.pollOrca(), ORCA_POLL_MS);
    } else {
      this.timer = setInterval(() => void this.prune(), PRUNE_MS);
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Handles a Claude Code hook event. Returns an error message, or null. */
  handleHook(body: unknown): string | null {
    const parsed = HookPayloadSchema.safeParse(body);
    if (!parsed.success) return 'invalid hook payload';
    // With Orca as the source the same sessions are already known; hooks would duplicate them.
    if (this.backend.kind !== 'hooks') return null;
    const now = this.now();
    const note = this.backend.tracker.apply(parsed.data, now);
    if (note) this.options.onNote?.(note.text, now);
    this.publish();
    return null;
  }

  async sendPrompt(prompt: Prompt, sessionId: string | undefined): Promise<CommandResult> {
    // Without a named session the prompt goes to the most recently active one that takes input.
    const session = sessionId
      ? this.source.get(sessionId)
      : this.source.list().find((item) => item.controllable);
    const problem = this.inputProblem(session);
    if (problem) return { ok: false, message: problem };
    try {
      await this.input.submit(session!.target!, prompt.text);
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Could not send' };
    }
    this.source.mark(session!.id, 'working', prompt.text, this.now());
    this.publish();
    return { ok: true, message: `Sent to ${session!.project}` };
  }

  async respond(sessionId: string, decision: 'approve' | 'deny'): Promise<CommandResult> {
    const session = this.source.get(sessionId);
    const problem = this.inputProblem(session);
    if (problem) return { ok: false, message: problem };
    if (session!.status !== 'waiting') return { ok: false, message: 'Nothing to answer' };
    try {
      // Agent menus open with the affirmative option selected; Escape declines.
      await this.input.key(session!.target!, decision === 'approve' ? 'Enter' : 'Escape');
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Could not send' };
    }
    const approved = decision === 'approve';
    this.source.mark(
      sessionId,
      approved ? 'working' : 'idle',
      approved ? 'Approved' : 'Denied',
      this.now(),
    );
    this.publish();
    return { ok: true, message: approved ? 'Approved' : 'Denied' };
  }

  private inputProblem(session: SessionRecord | undefined): string | null {
    if (!session) return 'No agent session';
    if (!session.target || !session.controllable) return `${session.project} cannot take input`;
    return null;
  }

  private async pollOrca(): Promise<void> {
    if (this.backend.kind !== 'orca' || this.polling) return;
    this.polling = true;
    try {
      const notes = await this.backend.source.refresh();
      const now = this.now();
      for (const note of notes) this.options.onNote?.(note.text, now);
      this.publish();
    } catch (error) {
      // Orca restarting or busy; the last known sessions stay until the next poll.
      console.warn('[agents]', error instanceof Error ? error.message : error);
    } finally {
      this.polling = false;
    }
  }

  private async prune(): Promise<void> {
    if (this.backend.kind !== 'hooks') return;
    const { tracker, tmux } = this.backend;
    const live = new Map<string, Set<string>>();
    for (const socket of tracker.sockets()) {
      const panes = await tmux.panes(socket);
      if (panes) live.set(socket, panes);
    }
    if (tracker.prune(live, this.now())) this.publish();
  }

  private publish(): void {
    const sessions = this.source.list().map(({ target: _target, ...session }) => session);
    // Polling produces identical lists most of the time; only real changes are broadcast.
    if (JSON.stringify(sessions) === JSON.stringify(this.store.state.sessions)) return;
    this.store.update((state) => (state.sessions = sessions));
  }
}
