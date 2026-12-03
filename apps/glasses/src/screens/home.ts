import { formatDuration, localDate, truncate, type State } from '@g2-deck/protocol';
import type { Screen, View } from '../view.ts';
import { clock, lines, sideMenu } from './layout.ts';
import { claudeScreen } from './claude.ts';
import { journalScreen } from './journal.ts';
import { musicScreen } from './music.ts';
import { sessionScreen } from './session.ts';
import { walkScreen } from './walk.ts';

const MENU = ['Music', 'Claude', 'Prompts', 'Walk', 'Journal'];

export function musicLine(remote: State): string {
  const { connected, track } = remote.spotify;
  if (!connected) return 'Spotify not connected';
  if (!track) return 'Nothing playing';
  return `${track.isPlaying ? '>' : '||'} ${truncate(track.title, 28)}\n   ${truncate(track.artist, 28)}`;
}

export function claudeLine(remote: State): string {
  const sessions = remote.sessions;
  if (sessions.length === 0) return 'Claude: no sessions';
  const count = (status: string) => sessions.filter((session) => session.status === status).length;
  const parts = [
    count('waiting') && `${count('waiting')} waiting`,
    count('working') && `${count('working')} working`,
    count('idle') && `${count('idle')} idle`,
  ].filter(Boolean);
  const waiting = sessions.find((session) => session.status === 'waiting');
  return lines(
    `Claude: ${parts.join(', ')}`,
    waiting && `   ! ${truncate(waiting.project, 24)} needs you`,
  );
}

export function recorderLine(view: View): string {
  const speech = formatDuration(view.remote.journal.todaySpeechSec);
  switch (view.recorder) {
    case 'off':
      return 'Journal: off';
    case 'paused':
      return 'Journal: PAUSED';
    case 'waiting':
      return 'Journal: waiting for mic';
    default:
      return `● REC ${view.recorder}  ${speech}`;
  }
}

function info(view: View): string {
  if (view.link === 'unconfigured') {
    return lines(
      `G2 Deck  ${clock(view.now)}`,
      '',
      'Open G2 Deck on your phone',
      'and enter the bridge URL',
      'and token.',
      '',
      'Walk works without it.',
    );
  }
  const steps = view.remote.steps;
  const link =
    view.link === 'online' ? '' : view.link === 'connecting' ? 'Connecting...' : 'Bridge offline';
  return lines(
    `G2 Deck  ${clock(view.now)}${link ? `  ${link}` : ''}`,
    '',
    musicLine(view.remote),
    claudeLine(view.remote),
    steps && steps.date === localDate(view.now) && `Steps: ${steps.steps.toLocaleString('en-US')}`,
    view.walk.active && `Walking ${(view.walk.distanceM / 1000).toFixed(2)} km`,
    recorderLine(view),
    view.flash && `\n${view.flash}`,
  );
}

export function homeScreen(): Screen {
  return {
    render: (view) => sideMenu(MENU, info(view), 180),
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.exit();
      if (event.kind !== 'tap') return;
      const screens = [
        musicScreen,
        claudeScreen,
        () => sessionScreen(null),
        walkScreen,
        journalScreen,
      ];
      const open = screens[event.index ?? 0];
      if (open) nav.push(open());
    },
  };
}
