import type { CommandResult, SpotifyAction, Track } from '@g2-deck/protocol';
import type { Store } from '../store.ts';
import type { SpotifyAuth } from './auth.ts';
import { SpotifyError, type SpotifyClient } from './client.ts';

const POLL_MS = 3000;
const VOLUME_STEP = 10;

export interface SpotifyServiceOptions {
  /** Called when a different track starts playing. */
  onTrackStarted?: (track: Track) => void;
  now?: () => number;
}

/** Keeps playback state in the store and executes playback commands. */
export class SpotifyService {
  private timer: NodeJS.Timeout | undefined;
  private watchers = 0;
  private pausedUntil = 0;
  private lastTrackKey = '';
  private readonly now: () => number;

  constructor(
    private readonly store: Store,
    private readonly auth: SpotifyAuth,
    private readonly client: SpotifyClient,
    private readonly options: SpotifyServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.store.update((state) => (state.spotify.connected = auth.connected));
  }

  /** Polling runs only while someone is watching. */
  addWatcher(): void {
    this.watchers += 1;
    if (this.watchers === 1) {
      void this.refresh();
      this.timer = setInterval(() => void this.refresh(), POLL_MS);
    }
  }

  removeWatcher(): void {
    this.watchers = Math.max(0, this.watchers - 1);
    if (this.watchers === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async refresh(): Promise<void> {
    if (!this.auth.connected) {
      this.store.update((state) => {
        state.spotify = { connected: false, track: null, device: null, updatedAt: this.now() };
      });
      return;
    }
    if (this.now() < this.pausedUntil) return;
    try {
      const playback = await this.client.getPlayback();
      this.store.update((state) => {
        state.spotify = { connected: true, ...playback, updatedAt: this.now() };
      });
      const track = playback.track;
      const key = track ? `${track.title}\n${track.artist}` : '';
      if (track?.isPlaying && key !== this.lastTrackKey) {
        this.lastTrackKey = key;
        this.options.onTrackStarted?.(track);
      }
    } catch (error) {
      if (error instanceof SpotifyError && error.retryAfterSec) {
        this.pausedUntil = this.now() + error.retryAfterSec * 1000;
      }
      if (!this.auth.connected) {
        this.store.update((state) => (state.spotify.connected = false));
      }
      console.warn('[spotify]', error instanceof Error ? error.message : error);
    }
  }

  async execute(action: SpotifyAction): Promise<CommandResult> {
    if (!this.auth.connected) return { ok: false, message: 'Spotify is not connected' };
    const { track, device } = this.store.state.spotify;
    try {
      switch (action) {
        case 'toggle':
          await (track?.isPlaying ? this.client.pause() : this.client.play());
          break;
        case 'next':
          await this.client.next();
          break;
        case 'previous':
          await this.client.previous();
          break;
        case 'volumeUp':
        case 'volumeDown': {
          if (!device) return { ok: false, message: 'No active Spotify device' };
          if (!device.supportsVolume || device.volume === null) {
            return { ok: false, message: `${device.name} has no remote volume` };
          }
          const delta = action === 'volumeUp' ? VOLUME_STEP : -VOLUME_STEP;
          const volume = Math.max(0, Math.min(100, device.volume + delta));
          await this.client.setVolume(volume);
          // Reflect the change immediately; the next poll confirms it.
          this.store.update((state) => {
            if (state.spotify.device) state.spotify.device.volume = volume;
          });
          return { ok: true, message: `Volume ${volume}` };
        }
      }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Spotify error' };
    }
    // Spotify needs a moment before the player endpoint reflects a command.
    setTimeout(() => void this.refresh(), 400);
    return { ok: true };
  }
}
