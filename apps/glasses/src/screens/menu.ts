import type { Screen } from '../view.ts';
import { agentsScreen } from './agents.ts';
import { CursorMenu } from './cursor.ts';
import { journalScreen } from './journal.ts';
import { menuPage, menuRows } from './layout.ts';
import { musicScreen } from './music.ts';
import { walkScreen } from './walk.ts';

const ITEMS = [
  { label: 'Agents', open: agentsScreen },
  { label: 'Music', open: musicScreen },
  { label: 'Walk', open: walkScreen },
  { label: 'Journal', open: journalScreen },
];
const HEAD_LINES = 1;

/** The detail screens that do not fit on the deck. */
export function menuScreen(): Screen {
  const menu = new CursorMenu<() => Screen>(menuRows(HEAD_LINES));
  menu.set(ITEMS.map((item) => ({ key: item.label, label: item.label, action: item.open })));
  return {
    render: (view) => menuPage(view.flash || 'More', HEAD_LINES, menu.text()),
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      const hit = menu.input(event);
      if (hit === 'moved') return nav.refresh();
      if (hit) nav.push(hit.action());
    },
  };
}
