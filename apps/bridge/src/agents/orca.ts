import { truncate, type AgentSession } from '@g2-deck/protocol';
import type { Run } from '../exec.ts';
import {
  singleLine,
  type InputKey,
  type InputTarget,
  type SessionInput,
  type SessionRecord,
  type SessionSource,
} from './input.ts';
import type { SessionNote } from './sessions.ts';

type OrcaTarget = Extract<InputTarget, { kind: 'orca' }>;

interface OrcaReply<T> {
  ok?: boolean;
  result?: T;
  error?: { code?: string; message?: string };
}

export interface OrcaAgent {
  orcaSessionId?: string;
  kind?: string;
  agent?: string;
  /** working, blocked, waiting or done. */
  state?: string;
  workspace?: string;
  repo?: string;
  worktreeId?: string;
  /** `<tabId>:<leafId>` of the pane the agent runs in. */
  paneKey?: string;
  title?: string;
  lastAssistantMessage?: string;
  updatedAt?: number | string;
}

export interface OrcaTerminal {
  handle?: string;
  tabId?: string;
  leafId?: string;
  worktreePath?: string;
  connected?: boolean;
  writable?: boolean;
}

const FRIENDLY: Record<string, string> = {
  agent_prompt_blocked: 'The agent is showing a menu; answer it first',
  terminal_handle_stale: 'That terminal is gone',
  runtime_unavailable: 'Orca is busy; try again',
};

/** Thin wrapper around the `orca` command line. */
export class OrcaCli implements SessionInput<OrcaTarget> {
  constructor(
    private readonly bin: string,
    private readonly run: Run,
  ) {}

  /** Whether the Orca app is running and reachable. */
  async available(): Promise<boolean> {
    try {
      const status = await this.call<{ app?: { running?: boolean } }>(['status'], 8000);
      return status.app?.running === true;
    } catch {
      return false;
    }
  }

  async agents(): Promise<OrcaAgent[]> {
    return (await this.call<{ agents?: OrcaAgent[] }>(['agent', 'list'])).agents ?? [];
  }

  async terminals(): Promise<OrcaTerminal[]> {
    return (await this.call<{ terminals?: OrcaTerminal[] }>(['terminal', 'list'])).terminals ?? [];
  }

  async submit(target: OrcaTarget, text: string): Promise<void> {
    const line = singleLine(text);
    if (line === '') throw new Error('Nothing to send');
    await this.call(['terminal', 'send', '--terminal', target.handle, '--text', line, '--enter']);
  }

  /** Without --enter the text is written to the terminal verbatim, so control bytes work as keys. */
  async key(target: OrcaTarget, key: InputKey): Promise<void> {
    const bytes = key === 'Enter' ? '\r' : '\x1b';
    await this.call(['terminal', 'send', '--terminal', target.handle, '--text', bytes]);
  }

  private async call<T>(args: string[], timeoutMs = 15_000): Promise<T> {
    const result = await this.run(this.bin, [...args, '--json'], { timeoutMs });
    if (result.code === 127) throw new Error('orca is not installed');
    let reply: OrcaReply<T>;
    try {
      reply = JSON.parse(result.stdout) as OrcaReply<T>;
    } catch {
      throw new Error(result.stderr.trim().split('\n')[0] || `orca exited with ${result.code}`);
    }
    if (!reply.ok || reply.result === undefined) {
      const code = reply.error?.code ?? '';
      throw new Error(FRIENDLY[code] ?? reply.error?.message ?? 'orca command failed');
    }
    return reply.result;
  }
}

const STATUS: Record<string, AgentSession['status']> = {
  working: 'working',
  // Both mean the agent cannot continue without the user.
  blocked: 'waiting',
  waiting: 'waiting',
  done: 'idle',
};

function oneLine(text: string | undefined): string {
  return (text ?? '')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detailOf(agent: OrcaAgent, status: AgentSession['status']): string {
  if (status === 'waiting') return 'Needs your answer';
  if (status === 'working') return oneLine(agent.title) || 'Working';
  return oneLine(agent.lastAssistantMessage) || 'Done';
}

/** Repository and workspace, so two `develop` workspaces can be told apart. */
function projectOf(agent: OrcaAgent): string {
  const repo = agent.repo?.trim();
  const workspace = agent.workspace?.trim();
  if (repo && workspace && repo !== workspace) return `${repo}/${workspace}`;
  return repo || workspace || 'workspace';
}

export interface OrcaSessionOptions {
  /** Idle sessions untouched for this long are left out; 0 keeps them all. */
  idleHours?: number;
  now?: number;
}

/**
 * Builds session records from Orca's agent and terminal lists. Sleeping agents and sessions that
 * have been idle for too long are left out.
 */
export function sessionsFromOrca(
  agents: OrcaAgent[],
  terminals: OrcaTerminal[],
  options: OrcaSessionOptions = {},
): SessionRecord[] {
  const idleMs = (options.idleHours ?? 0) * 3_600_000;
  const cutoff = idleMs > 0 ? (options.now ?? Date.now()) - idleMs : -Infinity;
  const byPane = new Map<string, OrcaTerminal>();
  for (const terminal of terminals) {
    if (terminal.tabId && terminal.leafId)
      byPane.set(`${terminal.tabId}:${terminal.leafId}`, terminal);
  }
  const sessions: SessionRecord[] = [];
  for (const agent of agents) {
    const terminal = agent.paneKey ? byPane.get(agent.paneKey) : undefined;
    // Only agents in an open terminal can be shown live or receive input.
    if (!terminal?.handle || terminal.connected === false) continue;
    const status = STATUS[agent.state ?? ''] ?? 'idle';
    const updatedAt = Number(agent.updatedAt) || 0;
    if (status === 'idle' && updatedAt < cutoff) continue;
    sessions.push({
      id: agent.orcaSessionId ?? agent.paneKey!,
      agent: agent.agent ?? 'agent',
      project: projectOf(agent),
      cwd: terminal.worktreePath ?? '',
      status,
      detail: truncate(detailOf(agent, status), 120),
      controllable: terminal.writable !== false,
      updatedAt,
      target: { kind: 'orca', handle: terminal.handle },
    });
  }
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Session source backed by the Orca app. Works for every agent Orca runs, without hooks. */
export class OrcaSource implements SessionSource {
  private sessions: SessionRecord[] = [];
  /** Local status set after sending input, kept until Orca reports something newer. */
  private readonly marks = new Map<
    string,
    { status: AgentSession['status']; detail: string; at: number }
  >();

  constructor(
    private readonly cli: OrcaCli,
    private readonly options: OrcaSessionOptions = {},
  ) {}

  /** Reads the current sessions from Orca. Returns notes for sessions that just finished. */
  async refresh(): Promise<SessionNote[]> {
    const [agents, terminals] = await Promise.all([this.cli.agents(), this.cli.terminals()]);
    const previous = new Map(this.sessions.map((session) => [session.id, session]));
    const next = sessionsFromOrca(agents, terminals, { idleHours: this.options.idleHours });
    const notes: SessionNote[] = [];
    for (const session of next) {
      const mark = this.marks.get(session.id);
      if (mark) {
        if (session.updatedAt > mark.at) this.marks.delete(session.id);
        else Object.assign(session, { status: mark.status, detail: mark.detail });
      }
      const before = previous.get(session.id);
      if (before?.status === 'working' && session.status === 'idle') {
        notes.push({
          text: `${session.agent} finished in ${session.project}: ${truncate(session.detail, 200)}`,
        });
      }
    }
    for (const id of this.marks.keys()) {
      if (!next.some((session) => session.id === id)) this.marks.delete(id);
    }
    this.sessions = next;
    return notes;
  }

  list(): SessionRecord[] {
    return this.sessions;
  }

  get(id: string): SessionRecord | undefined {
    return this.sessions.find((session) => session.id === id);
  }

  mark(id: string, status: AgentSession['status'], detail: string, now: number): void {
    const session = this.get(id);
    if (!session) return;
    this.marks.set(id, { status, detail: truncate(detail, 120), at: now });
    session.status = status;
    session.detail = truncate(detail, 120);
  }
}
