import { formatDuration, localDate } from '@g2-deck/protocol';
import type { Screen, View } from '../view.ts';
import { clock, lines, textPage } from './layout.ts';

function pace(distanceM: number, elapsedSec: number): string {
  if (distanceM < 50) return '--';
  const secPerKm = elapsedSec / (distanceM / 1000);
  return `${Math.floor(secPerKm / 60)}'${String(Math.round(secPerKm % 60)).padStart(2, '0')}" /km`;
}

function content(view: View): string {
  const { walk, remote } = view;
  const steps =
    remote.steps && remote.steps.date === localDate(view.now) ? remote.steps.steps : null;
  const today =
    steps !== null ? `Steps today  ${steps.toLocaleString('en-US')}` : 'Steps today  --';

  if (!walk.active) {
    return lines(
      `Walk  ${clock(view.now)}`,
      today,
      '',
      walk.lastSummary,
      walk.error || 'Tap to start a walk',
      view.flash,
    );
  }
  const elapsedSec = (view.now - walk.startedAt) / 1000;
  const walked = steps !== null && walk.stepsAtStart !== null ? steps - walk.stepsAtStart : null;
  return lines(
    `Walking  ${formatDuration(elapsedSec)}`,
    `Distance  ${(walk.distanceM / 1000).toFixed(2)} km`,
    `Pace      ${pace(walk.distanceM, elapsedSec)}`,
    walked !== null && walked >= 0 && `Steps     +${walked.toLocaleString('en-US')}`,
    walk.accuracyM !== null ? `GPS +/-${Math.round(walk.accuracyM)} m` : 'Waiting for GPS...',
    '',
    'Tap to stop',
  );
}

export function walkScreen(): Screen {
  return {
    render: (view) => textPage(content(view)),
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      if (event.kind === 'tap') nav.toggleWalk();
    },
  };
}
