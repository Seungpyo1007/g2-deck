import { truncate, type AgentSession } from '@g2-deck/protocol';
import type { Screen } from '../view.ts';
import { headedList, lines, textPage } from './layout.ts';
import { sessionScreen } from './session.ts';

const MARK: Record<AgentSession['status'], string> = { waiting: '!', working: '>', idle: '-' };

export function agentsScreen(): Screen {
  // Ids in the order they were last drawn, so a tap maps to what the wearer saw.
  let shown: string[] = [];
  return {
    render(view) {
      const sessions = view.remote.sessions;
      shown = sessions.map((session) => session.id);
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
      const items = sessions.map(
        (session) => `${MARK[session.status]} ${truncate(session.project, 30)}  ${session.status}`,
      );
      return headedList(lines(`Agents (${sessions.length})`, view.flash), items, 64);
    },
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      if (event.kind !== 'tap') return;
      const id = shown[event.index ?? 0];
      if (!id) return;
      // Opening a session also makes it the target for prompts sent from Home.
      nav.setTarget(id);
      nav.push(sessionScreen(id));
    },
  };
}
