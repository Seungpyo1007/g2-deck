import { formatDuration, localDate, type Command } from '@g2-deck/protocol';
import type { Screen, View } from '../view.ts';
import { targetScreen } from './agents.ts';
import { CursorMenu, type MenuItem } from './cursor.ts';
import { DECK_ROWS, clock, deckPage, type DeckContent, type SideRow } from './layout.ts';
import { menuScreen } from './menu.ts';
import { fit, resolveTarget, waitingSession } from './target.ts';

/** Display widths, in the units of `fit`. */
const TITLE_UNITS = 40;
const DETAIL_UNITS = 46;
const ITEM_UNITS = 24;
const SIDE_UNITS = 17;

type Action = Command | 'switch' | 'more' | 'reconnect';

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

const MARK = { working: '●', idle: '○', waiting: '▲' } as const;

function sideRows(view: View): SideRow[] {
  const rows: SideRow[] = [];
  const { connected, track } = view.remote.spotify;
  if (connected && track) {
    rows.push({
      icon: 'note',
      text: `${track.isPlaying ? '' : '|| '}${fit(track.title, SIDE_UNITS - (track.isPlaying ? 0 : 3))}`,
    });
    rows.push({ text: fit(track.artist, SIDE_UNITS) });
  }

  const steps = view.remote.steps;
  if (view.walk.active) {
    rows.push({ icon: 'steps', text: `${(view.walk.distanceM / 1000).toFixed(2)} km` });
  } else if (steps && steps.date === localDate(view.now)) {
    rows.push({ icon: 'steps', text: steps.steps.toLocaleString('en-US') });
  }

  const speech = formatDuration(view.remote.journal.todaySpeechSec);
  if (view.recorder === 'paused') rows.push({ icon: 'mic', text: `|| ${speech}` });
  else if (view.recorder === 'waiting') rows.push({ icon: 'mic', text: '...' });
  else if (view.recorder !== 'off') rows.push({ icon: 'mic', text: speech });

  rows.push({ text: dateLine(view) });
  return rows;
}

/** The actions on the deck, most used first. */
export function deckItems(view: View): MenuItem<Action>[] {
  const items: MenuItem<Action>[] = [];
  const add = (key: string, label: string, action: Action) =>
    items.push({ key, label: fit(label, ITEM_UNITS), action });

  if (view.link === 'offline' || view.link === 'connecting') {
    add('reconnect', 'Reconnect', 'reconnect');
  }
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
      add('switch', 'Change target', 'switch');
    }
    add('toggle', 'Play / Pause', { kind: 'spotify', action: 'toggle' });
  }
  add('more', 'More', 'more');
  return items;
}

/** Everything on the deck except the menu. */
export function deckInfo(view: View): Omit<DeckContent, 'menu'> {
  const base = { clock: clock(view.now), power: view.power };
  if (view.link === 'unconfigured') {
    return {
      ...base,
      title: 'Welcome to G2 Deck',
      detail: 'Open G2 Deck on your phone to set it up',
      side: [{ text: dateLine(view) }],
    };
  }

  const target = resolveTarget(view.remote, view.targetId);
  const waiting = waitingSession(view.remote, view.targetId);

  let title: string;
  let detail: string;
  if (waiting) {
    title = `${MARK.waiting} ${fit(waiting.project, TITLE_UNITS - 14)} needs you`;
    detail = waiting.detail;
  } else if (target) {
    title = `${MARK[target.status]} ${fit(target.project, TITLE_UNITS - 2)}`;
    detail = target.detail;
  } else {
    title = 'No agent session';
    detail = 'Start an agent to send prompts';
  }
  return {
    ...base,
    title,
    detail: fit(view.flash || linkProblem(view) || detail, DETAIL_UNITS),
    side: sideRows(view),
  };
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
      if (hit.action === 'switch') return nav.push(targetScreen());
      if (hit.action === 'reconnect') return nav.reconnect();
      void nav.send(hit.action);
    },
  };
}
