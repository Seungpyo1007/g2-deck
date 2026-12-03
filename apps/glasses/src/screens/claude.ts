import { truncate, type ClaudeSession } from '@g2-deck/protocol';
import type { Screen } from '../view.ts';
import { headedList, lines, textPage } from './layout.ts';
import { sessionScreen } from './session.ts';

const MARK: Record<ClaudeSession['status'], string> = { waiting: '!', working: '>', idle: '-' };

export function claudeScreen(): Screen {
  // Ids in the order they were last drawn, so a tap maps to what the wearer saw.
  let shown: string[] = [];
  return {
    render(view) {
      const sessions = view.remote.sessions;
      shown = sessions.map((session) => session.id);
      if (sessions.length === 0) {
        return textPage(
          lines(
            'Claude',
            '',
            view.link === 'online' ? 'No sessions.' : 'Bridge offline.',
            'Start claude inside tmux',
            'to see it here.',
          ),
        );
      }
      const items = sessions.map(
        (session) => `${MARK[session.status]} ${truncate(session.project, 30)}  ${session.status}`,
      );
      return headedList(lines(`Claude sessions (${sessions.length})`, view.flash), items, 64);
    },
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      if (event.kind !== 'tap') return;
      const id = shown[event.index ?? 0];
      if (id) nav.push(sessionScreen(id));
    },
  };
}
