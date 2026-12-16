import type { AgentSession, State } from '@g2-deck/protocol';

/** The state with the sessions the wearer hid on the phone taken out. */
export function withoutHidden(remote: State, hidden: string[]): State {
  if (hidden.length === 0) return remote;
  return { ...remote, sessions: remote.sessions.filter((s) => !hidden.includes(s.project)) };
}

/**
 * The session prompts go to: the one the wearer picked while it still exists, otherwise the most
 * recently active session that takes input.
 */
export function resolveTarget(remote: State, targetId: string | null): AgentSession | undefined {
  const picked = targetId ? remote.sessions.find((session) => session.id === targetId) : undefined;
  return picked ?? remote.sessions.find((session) => session.controllable) ?? remote.sessions[0];
}

/** The session whose question should be answered first; the target wins when it is waiting. */
export function waitingSession(remote: State, targetId: string | null): AgentSession | undefined {
  const target = resolveTarget(remote, targetId);
  if (target?.status === 'waiting' && target.controllable) return target;
  return remote.sessions.find((session) => session.status === 'waiting' && session.controllable);
}

/**
 * Shortens text to a display width, counting wide characters (Hangul, CJK) as two, so a line
 * stays on one row in the proportional firmware font.
 */
export function fit(text: string, units: number): string {
  let used = 0;
  let out = '';
  for (const char of text.replace(/\s+/g, ' ').trim()) {
    const width = /[ᄀ-ᇿ⺀-꓏가-힣豈-﫿＀-￯]/.test(char) ? 2 : 1;
    if (used + width > units) return out.trimEnd() + '…';
    out += char;
    used += width;
  }
  return out;
}
