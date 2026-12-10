import { formatDuration, localDate, type Command } from '@g2-deck/protocol';
import type { Nav, Screen, View } from '../view.ts';
import { CursorMenu, type MenuItem } from './cursor.ts';
import { DECK_ROWS, clock, deckPage, lines, type DeckContent } from './layout.ts';
import { menuScreen } from './menu.ts';
import { fit, nextTarget, resolveTarget, waitingSession } from './target.ts';

/** Display widths, in the units of `fit`. */
const TITLE_UNITS = 38;
const DETAIL_UNITS = 46;
const ITEM_UNITS = 24;
const SIDE_UNITS = 19;

type Action = Command | 'switch' | 'more';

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

function dateLine(view: View): string {
  return new Date(view.now).toLocaleDateString('en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function linkProblem(view: View): string | null {
  if (view.link === 'connecting') return 'Connecting...';
  if (view.link === 'offline') return 'Bridge offline';
  return null;
}

function musicLines(view: View): [string, string] {
  const { connected, track } = view.remote.spotify;
  if (!connected) return ['No music', ''];
  if (!track) return ['Nothing playing', ''];
  return [
    `${track.isPlaying ? '' : '|| '}${fit(track.title, SIDE_UNITS - (track.isPlaying ? 0 : 3))}`,
    fit(track.artist, SIDE_UNITS),
  ];
}

function walkLine(view: View): string {
  const steps = view.remote.steps;
  const today =
    steps && steps.date === localDate(view.now) ? steps.steps.toLocaleString('en-US') : null;
  if (view.walk.active) return `Walking ${(view.walk.distanceM / 1000).toFixed(2)} km`;
  return today ? `${today} steps` : '';
}

function recLine(view: View): string {
  const speech = formatDuration(view.remote.journal.todaySpeechSec);
  switch (view.recorder) {
    case 'off':
      return '';
    case 'paused':
      return `Rec paused · ${speech}`;
    case 'waiting':
      return 'Rec waiting for mic';
    default:
      return `Rec ${speech}`;
  }
}

/** The actions on the deck, most used first. */
export function deckItems(view: View): MenuItem<Action>[] {
  const items: MenuItem<Action>[] = [];
  const add = (key: string, label: string, action: Action) =>
    items.push({ key, label: fit(label, ITEM_UNITS), action });

  if (view.link !== 'unconfigured') {
    const target = resolveTarget(view.remote, view.targetId);
    const waiting = waitingSession(view.remote, view.targetId);
    // Answers sit above the prompts while an agent waits. The cursor does not jump to them, so a
    // tap that was already on its way never turns into an approval.
    if (waiting) {
      add('approve', 'Approve', {
        kind: 'agent.respond',
        sessionId: waiting.id,
        decision: 'approve',
      });
      add('deny', 'Deny', { kind: 'agent.respond', sessionId: waiting.id, decision: 'deny' });
    }
    for (const prompt of view.remote.prompts) {
      add(`prompt:${prompt.id}`, prompt.label, {
        kind: 'agent.prompt',
        promptId: prompt.id,
        sessionId: target?.id,
      });
    }
    if (view.remote.sessions.filter((session) => session.controllable).length > 1) {
      add('switch', 'Switch target', 'switch');
    }
    add('toggle', 'Play / Pause', { kind: 'spotify', action: 'toggle' });
    add('next', 'Next track', { kind: 'spotify', action: 'next' });
  }
  add('more', 'More', 'more');
  return items;
}

/** Everything on the deck except the menu. */
export function deckInfo(view: View): Omit<DeckContent, 'menu'> {
  const time = clock(view.now);
  if (view.link === 'unconfigured') {
    return {
      clock: time,
      title: 'Welcome to G2 Deck',
      detail: 'Open G2 Deck on your phone to set it up',
      side: dateLine(view),
    };
  }

  const target = resolveTarget(view.remote, view.targetId);
  const waiting = waitingSession(view.remote, view.targetId);
  const [music1, music2] = musicLines(view);
  const side = lines(music1, music2, '', walkLine(view), recLine(view), '', dateLine(view));

  let title: string;
  let detail: string;
  if (waiting) {
    title = `! ${fit(waiting.project, TITLE_UNITS - 12)} needs you`;
    detail = waiting.detail;
  } else if (target) {
    title = `${fit(target.project, TITLE_UNITS - 10)} · ${target.status}`;
    detail = target.detail;
  } else {
    title = 'No agent session';
    detail = 'Start an agent to send prompts';
  }
  return {
    clock: time,
    title,
    detail: fit(view.flash || linkProblem(view) || detail, DETAIL_UNITS),
    side,
  };
}

function switchTarget(nav: Nav): void {
  const view = nav.view();
  const next = nextTarget(view.remote, view.targetId);
  if (!next) return nav.flash('No other session');
  nav.setTarget(next.id);
  nav.flash(`Target: ${next.project}`);
}

/** Home: the deck. Everything at a glance, with prompts one tap away. */
export function homeScreen(): Screen {
  const menu = new CursorMenu<Action>(DECK_ROWS);
  let hadPrompts = false;
  return {
    render(view) {
      const items = deckItems(view);
      menu.set(items);
      // Prompts arrive after the first draw; the cursor starts on the first one.
      const prompt = items.find((item) => item.key.startsWith('prompt:'));
      if (prompt && !hadPrompts) menu.focus(prompt.key);
      hadPrompts = Boolean(prompt);
      return deckPage({ ...deckInfo(view), menu: menu.text() });
    },
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.exit();
      const hit = menu.input(event);
      if (hit === 'moved') return nav.refresh();
      if (!hit) return;
      if (hit.action === 'more') return nav.push(menuScreen());
      if (hit.action === 'switch') return switchTarget(nav);
      void nav.send(hit.action);
    },
  };
}
