import { formatDuration, type JournalDay } from '@g2-deck/protocol';
import type { Nav, Screen, View } from '../view.ts';
import { recorderLine } from './home.ts';
import { CursorMenu } from './cursor.ts';
import { lines, menuPage, menuRows } from './layout.ts';
import { readerScreen } from './reader.ts';

const RECENT_ENTRIES = 25;
const HEAD_LINES = 3;

type Item = 'yesterday' | 'today' | 'toggle';

function header(view: View): string {
  const journal = view.remote.journal;
  return lines(
    recorderLine(view),
    `Speech today ${formatDuration(journal.todaySpeechSec)}` +
      (journal.pending > 0 ? `, ${journal.pending} to transcribe` : ''),
    view.flash,
  );
}

export function todayDigest(day: JournalDay): string {
  const recent = day.entries.slice(-RECENT_ENTRIES);
  if (recent.length === 0) return 'Nothing recorded yet today.';
  return recent
    .map((entry) => `${/T(\d{2}:\d{2})/.exec(entry.start)?.[1] ?? ''} ${entry.text}`)
    .join('\n');
}

async function openToday(nav: Nav): Promise<void> {
  nav.flash('Loading...');
  const day = await nav.journalDay('today');
  if (!day) return nav.flash('Could not load today');
  nav.flash('');
  nav.push(readerScreen('Today', todayDigest(day)));
}

export function journalScreen(): Screen {
  let pauseItem: 'pause' | 'resume' | 'off' = 'off';
  const menu = new CursorMenu<Item>(menuRows(HEAD_LINES));
  return {
    render(view) {
      pauseItem = view.recorder === 'off' ? 'off' : view.remote.journal.paused ? 'resume' : 'pause';
      const toggle = {
        off: 'Recording is off (phone)',
        pause: 'Pause recording',
        resume: 'Resume recording',
      }[pauseItem];
      menu.set([
        { key: 'yesterday', label: 'Yesterday', action: 'yesterday' },
        { key: 'today', label: 'Today so far', action: 'today' },
        { key: 'toggle', label: toggle, action: 'toggle' },
      ]);
      return menuPage(header(view), HEAD_LINES, menu.text());
    },
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      const hit = menu.input(event);
      if (hit === 'moved') return nav.refresh();
      if (!hit) return;
      switch (hit.action) {
        case 'yesterday': {
          const brief = nav.view().remote.journal.brief;
          if (!brief) return nav.flash('No summary yet');
          return nav.push(readerScreen(brief.date, brief.text));
        }
        case 'today':
          return void openToday(nav);
        case 'toggle':
          if (pauseItem === 'off') return nav.flash('Turn recording on in the phone app');
          return void nav.send({ kind: 'journal.pause', paused: pauseItem === 'pause' });
      }
    },
  };
}
