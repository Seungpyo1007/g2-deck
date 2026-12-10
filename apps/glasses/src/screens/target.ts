import type { AgentSession, State } from '@g2-deck/protocol';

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

/** The session after the current target, for cycling through sessions that take input. */
export function nextTarget(remote: State, targetId: string | null): AgentSession | undefined {
  const candidates = remote.sessions.filter((session) => session.controllable);
  if (candidates.length === 0) return undefined;
  const current = resolveTarget(remote, targetId);
  const index = candidates.findIndex((session) => session.id === current?.id);
  return candidates[(index + 1) % candidates.length];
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
