import type { SpotifyDevice, Track } from '@g2-deck/protocol';
import type { Fetch, SpotifyAuth } from './auth.ts';

const API = 'https://api.spotify.com/v1';

export interface Playback {
  track: Track | null;
  device: SpotifyDevice | null;
}

export class SpotifyError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Seconds to wait before the next request, when rate limited. */
    readonly retryAfterSec?: number,
  ) {
    super(message);
  }
}

interface PlayerResponse {
  is_playing?: boolean;
  progress_ms?: number | null;
  device?: { name?: string; volume_percent?: number | null; supports_volume?: boolean };
  item?: {
    name?: string;
    duration_ms?: number;
    artists?: { name: string }[];
    album?: { name?: string };
    show?: { name?: string };
  } | null;
}

function friendlyMessage(status: number, reason: string | undefined, fallback: string): string {
  if (reason === 'PREMIUM_REQUIRED') return 'Spotify Premium is required';
  if (reason === 'NO_ACTIVE_DEVICE' || status === 404) return 'No active Spotify device';
  if (reason === 'VOLUME_CONTROL_DISALLOW') return 'This device does not allow volume control';
  if (status === 429) return 'Spotify rate limit reached';
  return fallback;
}

export class SpotifyClient {
  constructor(
    private readonly auth: SpotifyAuth,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  async getPlayback(): Promise<Playback> {
    const response = await this.request('GET', '/me/player?additional_types=track,episode');
    if (response.status === 204) return { track: null, device: null };
    const body = (await response.json()) as PlayerResponse;
    const item = body.item;
    return {
      track: item
        ? {
            title: item.name ?? '',
            artist: item.artists?.map((artist) => artist.name).join(', ') ?? item.show?.name ?? '',
            album: item.album?.name ?? '',
            durationMs: item.duration_ms ?? 0,
            progressMs: body.progress_ms ?? 0,
            isPlaying: body.is_playing ?? false,
          }
        : null,
      device: body.device
        ? {
            name: body.device.name ?? '',
            volume: body.device.volume_percent ?? null,
            supportsVolume: body.device.supports_volume ?? false,
          }
        : null,
    };
  }

  async play(): Promise<void> {
    await this.request('PUT', '/me/player/play');
  }

  async pause(): Promise<void> {
    await this.request('PUT', '/me/player/pause');
  }

  async next(): Promise<void> {
    await this.request('POST', '/me/player/next');
  }

  async previous(): Promise<void> {
    await this.request('POST', '/me/player/previous');
  }

  async setVolume(percent: number): Promise<void> {
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    await this.request('PUT', `/me/player/volume?volume_percent=${value}`);
  }

  private async request(method: string, path: string): Promise<Response> {
    let response = await this.send(method, path, false);
    if (response.status === 401) response = await this.send(method, path, true);
    if (response.ok) return response;

    let reason: string | undefined;
    let message = `Spotify request failed (${response.status})`;
    try {
      const body = (await response.json()) as { error?: { message?: string; reason?: string } };
      reason = body.error?.reason;
      if (body.error?.message) message = body.error.message;
    } catch {
      // Not every error has a JSON body.
    }
    const retryAfter = Number(response.headers.get('Retry-After'));
    throw new SpotifyError(
      friendlyMessage(response.status, reason, message),
      response.status,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }

  private async send(method: string, path: string, forceRefresh: boolean): Promise<Response> {
    const token = await this.auth.accessToken(forceRefresh);
    return this.fetchImpl(API + path, {
      method,
      headers: { Authorization: `Bearer ${token}` },
    });
  }
}
