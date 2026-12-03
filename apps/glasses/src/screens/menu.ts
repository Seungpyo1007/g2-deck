import type { Screen } from '../view.ts';
import { agentsScreen } from './agents.ts';
import { journalScreen } from './journal.ts';
import { headedList, lines } from './layout.ts';
import { musicScreen } from './music.ts';
import { walkScreen } from './walk.ts';

const ITEMS = [
  { label: 'Agents', open: agentsScreen },
  { label: 'Music', open: musicScreen },
  { label: 'Walk', open: walkScreen },
  { label: 'Journal', open: journalScreen },
];

/** The detail screens that do not fit on the deck. */
export function menuScreen(): Screen {
  return {
    render: (view) =>
      headedList(
        lines('More', view.flash),
        ITEMS.map((item) => item.label),
        64,
      ),
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      if (event.kind !== 'tap') return;
      const item = ITEMS[event.index ?? 0];
      if (item) nav.push(item.open());
    },
  };
}
