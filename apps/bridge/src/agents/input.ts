import type { AgentSession } from '@g2-deck/protocol';

/** Where a session's keyboard input goes. */
export type InputTarget =
  { kind: 'tmux'; pane: string; socket?: string } | { kind: 'orca'; handle: string };

export type InputKey = 'Enter' | 'Escape';

/** Types into a session's terminal. */
export interface SessionInput<T extends InputTarget = InputTarget> {
  /** Types text and submits it. */
  submit(target: T, text: string): Promise<void>;
  /** Sends a single key. */
  key(target: T, key: InputKey): Promise<void>;
}

export interface SessionRecord extends AgentSession {
  target?: InputTarget;
}

/** Provides the sessions shown on the glasses. */
export interface SessionSource {
  /** Most recently active first. */
  list(): SessionRecord[];
  get(id: string): SessionRecord | undefined;
  /** Reflects input sent on the user's behalf before the agent reports it. */
  mark(id: string, status: AgentSession['status'], detail: string, now: number): void;
}

/** A prompt is sent as one line: a line break would submit it early. */
export function singleLine(text: string): string {
  return text.replace(/\s*\n+\s*/g, ' ').trim();
}

/** Sends input to whichever terminal a session runs in. */
export class InputRouter implements SessionInput {
  constructor(
    private readonly tmux: SessionInput<Extract<InputTarget, { kind: 'tmux' }>>,
    private readonly orca: SessionInput<Extract<InputTarget, { kind: 'orca' }>>,
  ) {}

  submit(target: InputTarget, text: string): Promise<void> {
    return target.kind === 'tmux' ? this.tmux.submit(target, text) : this.orca.submit(target, text);
  }

  key(target: InputTarget, key: InputKey): Promise<void> {
    return target.kind === 'tmux' ? this.tmux.key(target, key) : this.orca.key(target, key);
  }
}
