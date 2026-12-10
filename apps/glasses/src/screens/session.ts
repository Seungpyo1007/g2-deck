import { truncate, type Command } from '@g2-deck/protocol';
import type { Screen } from '../view.ts';
import { CursorMenu, type MenuItem } from './cursor.ts';
import { lines, menuPage, menuRows, textPage } from './layout.ts';
import { fit, resolveTarget } from './target.ts';

const HEAD_LINES = 3;

/**
 * Actions for one session: permission answers while it waits, then the fixed prompts.
 * With `sessionId` null it follows the most recently active session.
 */
export function sessionScreen(sessionId: string | null): Screen {
  const menu = new CursorMenu<Command | null>(menuRows(HEAD_LINES));
  return {
    render(view) {
      const session = sessionId
        ? view.remote.sessions.find((item) => item.id === sessionId)
        : resolveTarget(view.remote, view.targetId);
      if (!session) {
        menu.set([]);
        return textPage(
          lines(
            sessionId ? 'Session ended' : 'Prompts',
            '',
            sessionId ? 'Double tap to go back.' : 'No agent session to send to.',
            !sessionId && 'Start an agent in Orca or tmux.',
          ),
        );
      }

      const items: MenuItem<Command | null>[] = [];
      if (session.status === 'waiting' && session.controllable) {
        for (const decision of ['approve', 'deny'] as const) {
          items.push({
            key: decision,
            label: decision === 'approve' ? 'Approve' : 'Deny',
            action: { kind: 'agent.respond', sessionId: session.id, decision },
          });
        }
      }
      for (const prompt of view.remote.prompts) {
        items.push({
          key: `prompt:${prompt.id}`,
          label: prompt.label,
          action: { kind: 'agent.prompt', promptId: prompt.id, sessionId: session.id },
        });
      }
      if (items.length === 0) {
        items.push({ key: 'none', label: 'No prompts. Add them on the phone.', action: null });
      }
      menu.set(items);

      const header = lines(
        `${truncate(session.project, 24)}  ${session.agent} [${session.status}]`,
        fit(session.detail, 46),
        view.flash || (session.controllable ? '' : 'View only'),
      );
      return menuPage(header, HEAD_LINES, menu.text());
    },
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      const hit = menu.input(event);
      if (hit === 'moved') return nav.refresh();
      if (hit?.action) void nav.send(hit.action);
    },
  };
}
