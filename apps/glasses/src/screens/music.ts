import { formatDuration, truncate, type SpotifyAction } from '@g2-deck/protocol';
import type { Screen, View } from '../view.ts';
import { headedList, lines } from './layout.ts';

const ITEMS: { label: string; action: SpotifyAction }[] = [
  { label: 'Play / Pause', action: 'toggle' },
  { label: 'Next', action: 'next' },
  { label: 'Previous', action: 'previous' },
  { label: 'Vol +', action: 'volumeUp' },
  { label: 'Vol -', action: 'volumeDown' },
];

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
  return {
    render: (view) =>
      headedList(
        header(view),
        ITEMS.map((item) => item.label),
        124,
      ),
    onInput(event, nav) {
      if (event.kind === 'doubleTap') return nav.pop();
      if (event.kind !== 'tap') return;
      const item = ITEMS[event.index ?? 0];
      if (item) void nav.send({ kind: 'spotify', action: item.action });
    },
  };
}
