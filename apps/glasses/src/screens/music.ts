import { formatDuration, truncate, type SpotifyAction } from '@g2-deck/protocol';
import type { Screen, View } from '../view.ts';
import { CursorMenu } from './cursor.ts';
import { lines, menuPage, menuRows } from './layout.ts';

const ITEMS: { label: string; action: SpotifyAction }[] = [
  { label: 'Play / Pause', action: 'toggle' },
  { label: 'Next', action: 'next' },
  { label: 'Previous', action: 'previous' },
  { label: 'Vol +', action: 'volumeUp' },
  { label: 'Vol -', action: 'volumeDown' },
];

const HEAD_LINES = 4;

function header(view: View): string {
  const { connected, track, device, updatedAt } = view.remote.spotify;
  if (view.link !== 'online' && !track) return lines('Music', 'Bridge offline');
  if (!connected) return lines('Music', 'Spotify is not connected.', 'Log in from the bridge.');
  if (!track) return lines('Music', 'Nothing playing', view.flash);

  // Advance the position locally between polls.
  const elapsed = track.isPlaying ? Math.max(0, view.now - updatedAt) : 0;
  const position = Math.min(track.durationMs, track.progressMs + elapsed);
  const volume = !device
    ? ''
    : device.supportsVolume && device.volume !== null
      ? `Vol ${device.volume}`
      : 'Vol n/a';
  return lines(
    truncate(track.title, 44),
    truncate(track.artist, 44),
    `${track.isPlaying ? '>' : '||'} ${formatDuration(position / 1000)} / ${formatDuration(track.durationMs / 1000)}   ${volume}`,
    view.flash || (device ? truncate(device.name, 44) : ''),
  );
}

export function musicScreen(): Screen {
  const menu = new CursorMenu<SpotifyAction>(menuRows(HEAD_LINES));
  menu.set(ITEMS.map((item) => ({ key: item.action, label: item.label, action: item.action })));
  return {
    render: (view) => menuPage(header(view), HEAD_LINES, menu.text()),
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      const hit = menu.input(event);
      if (hit === 'moved') return nav.refresh();
      if (hit) void nav.send({ kind: 'spotify', action: hit.action });
    },
  };
}
