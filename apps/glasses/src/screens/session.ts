import { truncate, type Command } from '@g2-deck/protocol';
import type { Screen } from '../view.ts';
import { headedList, lines, textPage } from './layout.ts';
import { resolveTarget } from './target.ts';

/**
 * Actions for one session: permission answers while it waits, then the fixed prompts.
 * With `sessionId` null it follows the most recently active session.
 */
export function sessionScreen(sessionId: string | null): Screen {
  let actions: (Command | null)[] = [];
  return {
    render(view) {
      const session = sessionId
        ? view.remote.sessions.find((item) => item.id === sessionId)
        : resolveTarget(view.remote, view.targetId);
      if (!session) {
        actions = [];
        return textPage(
          lines(
            sessionId ? 'Session ended' : 'Prompts',
            '',
            sessionId ? 'Double tap to go back.' : 'No agent session to send to.',
            !sessionId && 'Start an agent in Orca or tmux.',
          ),
        );
      }

      const items: string[] = [];
      actions = [];
      if (session.status === 'waiting' && session.controllable) {
        items.push('Approve', 'Deny');
        actions.push(
          { kind: 'agent.respond', sessionId: session.id, decision: 'approve' },
          { kind: 'agent.respond', sessionId: session.id, decision: 'deny' },
        );
      }
      view.remote.prompts.forEach((prompt, index) => {
        items.push(`${index + 1}. ${prompt.label}`);
        actions.push({ kind: 'agent.prompt', promptId: prompt.id, sessionId: session.id });
      });
      if (items.length === 0) {
        items.push('No prompts. Add them on the phone.');
        actions.push(null);
      }

      const header = lines(
        `${truncate(session.project, 24)}  ${session.agent} [${session.status}]`,
        truncate(session.detail, 90),
        view.flash || (session.controllable ? '' : 'View only'),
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
