import { formatDuration, localDate, type AgentSession, type Command } from '@g2-deck/protocol';
import type { Nav, Screen, View } from '../view.ts';
import { clock, deckPage, lines, type DeckContent } from './layout.ts';
import { menuScreen } from './menu.ts';
import { fit, nextTarget, resolveTarget, waitingSession } from './target.ts';

/** Display width of one value line on the deck. */
const VALUE_UNITS = 25;
const ALERT_UNITS = 34;
const ITEM_UNITS = 15;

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

function statusLine(view: View): string {
  if (view.flash) return view.flash;
  if (view.link === 'connecting') return 'Connecting...';
  if (view.link === 'offline') return 'Bridge offline';
  const date = new Date(view.now).toLocaleDateString('en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const recording = view.recorder === 'glasses' || view.recorder === 'phone';
  return `${date}${recording ? ' · recording' : view.recorder === 'paused' ? ' · rec paused' : ''}`;
}

function agentRows(target: AgentSession | undefined): [string, string] {
  if (!target) return ['No session', 'Start an agent to send prompts'];
  return [
    `${fit(target.project, VALUE_UNITS - 10)} · ${target.status}`,
    fit(target.detail, VALUE_UNITS),
  ];
}

function musicRows(view: View): [string, string] {
  const { connected, track } = view.remote.spotify;
  if (!connected) return ['Not connected', ''];
  if (!track) return ['Nothing playing', ''];
  return [
    `${track.isPlaying ? '' : '|| '}${fit(track.title, VALUE_UNITS - 3)}`,
    fit(track.artist, VALUE_UNITS),
  ];
}

function walkRow(view: View): string {
  const steps = view.remote.steps;
  const today =
    steps && steps.date === localDate(view.now) ? steps.steps.toLocaleString('en-US') : null;
  if (view.walk.active) {
    const km = (view.walk.distanceM / 1000).toFixed(2);
    return `walking ${km} km${today ? ` · ${today}` : ''}`;
  }
  return today ? `${today} steps` : '--';
}

function recRow(view: View): string {
  const speech = formatDuration(view.remote.journal.todaySpeechSec);
  switch (view.recorder) {
    case 'off':
      return 'off';
    case 'paused':
      return `paused · ${speech}`;
    case 'waiting':
      return 'waiting for mic';
    default:
      return `${view.recorder} · ${speech}`;
  }
}

/** Builds the deck and the action behind each list item, in the same order. */
export function buildDeck(view: View): { content: DeckContent; actions: Action[] } {
  const items: string[] = [];
  const actions: Action[] = [];
  const add = (label: string, action: Action) => {
    items.push(fit(label, ITEM_UNITS));
    actions.push(action);
  };

  if (view.link === 'unconfigured') {
    add('More', 'more');
    return {
      content: {
        clock: clock(view.now),
        status: 'Welcome to G2 Deck',
        labels: 'SETUP',
        values: lines('Open G2 Deck on your', 'phone and enter the', 'bridge URL and token.'),
        items,
      },
      actions,
    };
  }

  const target = resolveTarget(view.remote, view.targetId);
  const waiting = waitingSession(view.remote, view.targetId);

  // Answers come first while an agent waits, then the prompts, which are used most.
  if (waiting) {
    add('Approve', { kind: 'agent.respond', sessionId: waiting.id, decision: 'approve' });
    add('Deny', { kind: 'agent.respond', sessionId: waiting.id, decision: 'deny' });
  }
  for (const prompt of view.remote.prompts) {
    add(prompt.label, { kind: 'agent.prompt', promptId: prompt.id, sessionId: target?.id });
  }
  if (view.remote.sessions.filter((session) => session.controllable).length > 1) {
    add('Switch target', 'switch');
  }
  add('Play / Pause', { kind: 'spotify', action: 'toggle' });
  add('Next track', { kind: 'spotify', action: 'next' });
  add('More', 'more');

  const [music1, music2] = musicRows(view);
  const base = { clock: clock(view.now), status: statusLine(view), items };

  if (waiting) {
    return {
      content: {
        ...base,
        alert: lines(
          `${fit(waiting.project, ALERT_UNITS - 6)} asks`,
          fit(waiting.detail, ALERT_UNITS),
          `${waiting.agent} is waiting for you`,
        ),
        labels: lines('MUSIC', 'WALK', 'REC'),
        values: lines(music1, walkRow(view), recRow(view)),
      },
      actions,
    };
  }

  const [agent1, agent2] = agentRows(target);
  return {
    content: {
      ...base,
      labels: lines('AGENT', '', '', 'MUSIC', '', '', 'WALK', 'REC'),
      values: lines(agent1, agent2, '', music1, music2, '', walkRow(view), recRow(view)),
    },
    actions,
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
  let actions: Action[] = [];
  return {
    render(view) {
      const deck = buildDeck(view);
      actions = deck.actions;
      return deckPage(deck.content);
    },
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.exit();
      if (event.kind !== 'tap') return;
      const action = actions[event.index ?? 0];
      if (action === undefined) return;
      if (action === 'more') return nav.push(menuScreen());
      if (action === 'switch') return switchTarget(nav);
      void nav.send(action);
    },
  };
}
