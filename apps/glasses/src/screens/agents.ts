import { truncate, type AgentSession } from '@g2-deck/protocol';
import type { Screen } from '../view.ts';
import { CursorMenu } from './cursor.ts';
import { lines, menuPage, menuRows, textPage } from './layout.ts';
import { sessionScreen } from './session.ts';

const MARK: Record<AgentSession['status'], string> = { waiting: '!', working: '*', idle: '-' };
const HEAD_LINES = 1;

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
          label: `${MARK[session.status]} ${truncate(session.project, 30)}  ${session.status}`,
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
