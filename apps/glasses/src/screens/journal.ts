import { formatDuration, type JournalDay } from '@g2-deck/protocol';
import type { Nav, Screen, View } from '../view.ts';
import { recorderLine } from './home.ts';
import { headedList, lines } from './layout.ts';
import { readerScreen } from './reader.ts';

const RECENT_ENTRIES = 25;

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
  return {
    render(view) {
      pauseItem = view.recorder === 'off' ? 'off' : view.remote.journal.paused ? 'resume' : 'pause';
      const toggle = {
        off: 'Recording is off (phone)',
        pause: 'Pause recording',
        resume: 'Resume recording',
      }[pauseItem];
      return headedList(header(view), ['Yesterday', 'Today so far', toggle], 100);
    },
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      if (event.kind !== 'tap') return;
      switch (event.index ?? 0) {
        case 0: {
          const brief = nav.view().remote.journal.brief;
          if (!brief) return nav.flash('No summary yet');
          return nav.push(readerScreen(brief.date, brief.text));
        }
        case 1:
          return void openToday(nav);
        case 2:
          if (pauseItem === 'off') return nav.flash('Turn recording on in the phone app');
          return void nav.send({ kind: 'journal.pause', paused: pauseItem === 'pause' });
      }
    },
  };
}
