import { truncate, type ClaudeSession, type Command, type State } from '@g2-deck/protocol';
import type { Screen } from '../view.ts';
import { headedList, lines, textPage } from './layout.ts';

function resolve(remote: State, sessionId: string | null): ClaudeSession | undefined {
  if (sessionId) return remote.sessions.find((session) => session.id === sessionId);
  // Without a fixed session, follow the one prompts would go to.
  return remote.sessions.find((session) => session.controllable) ?? remote.sessions[0];
}

/**
 * Actions for one session: permission answers while it waits, then the fixed prompts.
 * With `sessionId` null it follows the most recently active session.
 */
export function sessionScreen(sessionId: string | null): Screen {
  let actions: (Command | null)[] = [];
  return {
    render(view) {
      const session = resolve(view.remote, sessionId);
      if (!session) {
        actions = [];
        return textPage(
          lines(
            sessionId ? 'Session ended' : 'Prompts',
            '',
            sessionId ? 'Double tap to go back.' : 'No Claude session to send to.',
            !sessionId && 'Start claude inside tmux.',
          ),
        );
      }

      const items: string[] = [];
      actions = [];
      if (session.status === 'waiting' && session.controllable) {
        items.push('Approve', 'Deny');
        actions.push(
          { kind: 'claude.respond', sessionId: session.id, decision: 'approve' },
          { kind: 'claude.respond', sessionId: session.id, decision: 'deny' },
        );
      }
      view.remote.prompts.forEach((prompt, index) => {
        items.push(`${index + 1}. ${prompt.label}`);
        actions.push({ kind: 'claude.prompt', promptId: prompt.id, sessionId: session.id });
      });
      if (items.length === 0) {
        items.push('No prompts. Add them on the phone.');
        actions.push(null);
      }

      const header = lines(
        `${truncate(session.project, 30)}  [${session.status}]`,
        truncate(session.detail, 90),
        view.flash || (session.controllable ? '' : 'Not in tmux: view only'),
      );
      return headedList(header, items, 112);
    },
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      if (event.kind !== 'tap') return;
      const action = actions[event.index ?? 0];
      if (action) void nav.send(action);
    },
  };
}
