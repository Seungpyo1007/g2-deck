import type { AgentSession } from '@g2-deck/protocol';
import type { Screen } from '../view.ts';
import { CursorMenu } from './cursor.ts';
import { lines, menuPage, menuRows, textPage } from './layout.ts';
import { sessionScreen } from './session.ts';
import { fit, resolveTarget } from './target.ts';

const MARK: Record<AgentSession['status'], string> = { waiting: '!', working: '*', idle: '-' };
const HEAD_LINES = 1;

function sessionLabel(session: AgentSession): string {
  return `${MARK[session.status]} ${fit(session.project, 34)}  ${session.status}`;
}

/** Picks the session prompts go to, then returns. Busy sessions come first. */
export function targetScreen(): Screen {
  const menu = new CursorMenu<string>(menuRows(HEAD_LINES));
  let focused = false;
  return {
    render(view) {
      const rank = { waiting: 0, working: 1, idle: 2 };
      const sessions = view.remote.sessions
        .filter((session) => session.controllable)
        .sort((a, b) => rank[a.status] - rank[b.status] || b.updatedAt - a.updatedAt);
      menu.set(
        sessions.map((session) => ({
          key: session.id,
          label: sessionLabel(session),
          action: session.id,
        })),
      );
      // Open on the current target so a second tap changes nothing.
      const current = resolveTarget(view.remote, view.targetId);
      if (!focused && current) menu.focus(current.id);
      focused = true;
      return menuPage(view.flash || 'Send prompts to', HEAD_LINES, menu.text());
    },
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      const hit = menu.input(event);
      if (hit === 'moved') return nav.refresh();
      if (!hit) return;
      nav.setTarget(hit.action);
      nav.pop();
    },
  };
}

export function agentsScreen(): Screen {
  const menu = new CursorMenu<string>(menuRows(HEAD_LINES));
  return {
    render(view) {
      const sessions = view.remote.sessions;
      if (sessions.length === 0) {
        return textPage(
          lines(
            'Agents',
            '',
            view.link === 'online' ? 'No sessions.' : 'Bridge offline.',
            'Start an agent in Orca',
            'or claude inside tmux.',
          ),
        );
      }
      menu.set(
        sessions.map((session) => ({
          key: session.id,
          label: sessionLabel(session),
          action: session.id,
        })),
      );
      return menuPage(view.flash || `Agents (${sessions.length})`, HEAD_LINES, menu.text());
    },
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      const hit = menu.input(event);
      if (hit === 'moved') return nav.refresh();
      if (!hit) return;
      // Opening a session also makes it the target for prompts sent from Home.
      nav.setTarget(hit.action);
      nav.push(sessionScreen(hit.action));
    },
  };
}
