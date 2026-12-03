import { basename } from 'node:path';
import { z } from 'zod';
import { truncate, type AgentSession } from '@g2-deck/protocol';
import type { SessionRecord, SessionSource } from './input.ts';

/** Hook payload as forwarded by scripts/claude-hook.sh. Unknown fields are ignored. */
export const HookPayloadSchema = z.object({
  hook_event_name: z.string(),
  session_id: z.string().min(1),
  cwd: z.string().optional(),
  prompt: z.string().optional(),
  tool_name: z.string().optional(),
  tool_input: z.record(z.string(), z.unknown()).optional(),
  message: z.string().optional(),
  notification_type: z.string().optional(),
  last_assistant_message: z.string().optional(),
  /** Added by the hook script. */
  tmux_pane: z.string().optional(),
  tmux_socket: z.string().optional(),
  orca_terminal: z.string().optional(),
});
export type HookPayload = z.infer<typeof HookPayloadSchema>;

/** Something worth adding to the journal timeline. */
export interface SessionNote {
  text: string;
}

const DETAIL_MAX = 120;
const STALE_MS = 12 * 60 * 60 * 1000;

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function describeTool(name: string, input: Record<string, unknown> | undefined): string {
  const filePath = input?.file_path ?? input?.path ?? input?.notebook_path;
  if (typeof filePath === 'string') return `${name} ${basename(filePath)}`;
  for (const key of ['command', 'pattern', 'query', 'url', 'description']) {
    const value = input?.[key];
    if (typeof value === 'string') return `${name}: ${oneLine(value)}`;
  }
  return name;
}

/** Session source that tracks Claude Code sessions from hook events. */
export class SessionTracker implements SessionSource {
  private readonly sessions = new Map<string, SessionRecord>();

  /** Applies one hook event. Returns a timeline note for notable events. */
  apply(payload: HookPayload, now: number): SessionNote | null {
    const event = payload.hook_event_name;
    if (event === 'SessionEnd') {
      this.sessions.delete(payload.session_id);
      return null;
    }

    const session = this.upsert(payload, now);
    const set = (status: AgentSession['status'], detail: string) => {
      session.status = status;
      session.detail = truncate(oneLine(detail), DETAIL_MAX);
    };

    switch (event) {
      case 'SessionStart':
        set('idle', 'Session started');
        return { text: `Claude session started in ${session.project}` };
      case 'UserPromptSubmit':
        set('working', payload.prompt ?? 'Working');
        return {
          text: `Prompt in ${session.project}: ${truncate(oneLine(payload.prompt ?? ''), 200)}`,
        };
      case 'PreToolUse':
        set('working', describeTool(payload.tool_name ?? 'Tool', payload.tool_input));
        return null;
      case 'PostToolUse':
      case 'PostToolUseFailure':
        // A tool finishing means any permission prompt has been answered.
        if (session.status === 'waiting') set('working', 'Working');
        return null;
      case 'PermissionRequest':
        set('waiting', `Allow ${describeTool(payload.tool_name ?? 'tool', payload.tool_input)}?`);
        return null;
      case 'Notification':
        if (payload.notification_type === 'permission_prompt' && session.status !== 'waiting') {
          set('waiting', payload.message ?? 'Permission needed');
        }
        return null;
      case 'Stop': {
        const last = oneLine(payload.last_assistant_message ?? '');
        set('idle', last || 'Done');
        return { text: `Claude finished in ${session.project}: ${truncate(last, 200)}` };
      }
      default:
        return null;
    }
  }

  get(id: string): SessionRecord | undefined {
    return this.sessions.get(id);
  }

  /** The session a prompt goes to when none is named: the most recently active controllable one. */
  defaultTarget(): SessionRecord | undefined {
    return this.list().find((session) => session.controllable);
  }

  /** Marks a session after input was sent on the user's behalf. */
  mark(id: string, status: AgentSession['status'], detail: string, now: number): void {
    const session = this.sessions.get(id);
    if (!session) return;
    session.status = status;
    session.detail = truncate(oneLine(detail), DETAIL_MAX);
    session.updatedAt = now;
  }

  /** Most recently active first. */
  list(): SessionRecord[] {
    return [...this.sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  snapshot(): AgentSession[] {
    return this.list().map(({ target: _target, ...session }) => session);
  }

  /**
   * Drops sessions whose tmux pane is gone and sessions without a pane that have been silent for
   * a long time. `livePanes` maps a socket ('' for the default) to its pane ids; a socket that is
   * absent could not be queried and its sessions are kept.
   */
  prune(livePanes: Map<string, Set<string>>, now: number): boolean {
    let changed = false;
    for (const [id, session] of this.sessions) {
      const tmux = session.target?.kind === 'tmux' ? session.target : undefined;
      const panes = tmux ? livePanes.get(tmux.socket ?? '') : undefined;
      const paneGone = tmux !== undefined && panes !== undefined && !panes.has(tmux.pane);
      const stale = now - session.updatedAt > STALE_MS;
      if (paneGone || stale) {
        this.sessions.delete(id);
        changed = true;
      }
    }
    return changed;
  }

  sockets(): string[] {
    const sockets = new Set<string>();
    for (const session of this.sessions.values()) {
      if (session.target?.kind === 'tmux') sockets.add(session.target.socket ?? '');
    }
    return [...sockets];
  }

  private upsert(payload: HookPayload, now: number): SessionRecord {
    let session = this.sessions.get(payload.session_id);
    if (!session) {
      session = {
        id: payload.session_id,
        agent: 'claude',
        project: '',
        cwd: '',
        status: 'idle',
        detail: '',
        controllable: false,
        updatedAt: now,
      };
      this.sessions.set(payload.session_id, session);
    }
    if (payload.cwd) {
      session.cwd = payload.cwd;
      session.project = basename(payload.cwd) || payload.cwd;
    }
    // Orca's own terminal handle is preferred: it also works when Orca wraps tmux.
    if (payload.orca_terminal) {
      session.target = { kind: 'orca', handle: payload.orca_terminal };
    } else if (payload.tmux_pane) {
      session.target = {
        kind: 'tmux',
        pane: payload.tmux_pane,
        socket: payload.tmux_socket || undefined,
      };
    }
    session.controllable = session.target !== undefined;
    session.updatedAt = now;
    return session;
  }
}
