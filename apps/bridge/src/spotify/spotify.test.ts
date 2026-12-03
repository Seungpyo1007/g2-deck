import { describe, expect, it } from 'vitest';
import type { JsonFile } from '../config.ts';
import { Store } from '../store.ts';
import { SpotifyAuth, type Fetch, type SpotifyTokens } from './auth.ts';
import { SpotifyClient } from './client.ts';
import { SpotifyService } from './service.ts';

function memoryFile(initial?: SpotifyTokens) {
  let value = initial;
  return {
    read: () => value,
    write: (next: SpotifyTokens) => void (value = next),
  } as unknown as JsonFile<SpotifyTokens>;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const PLAYER = {
  is_playing: true,
  progress_ms: 1000,
  device: { name: 'MacBook', volume_percent: 95, supports_volume: true },
  item: {
    name: 'Song',
    duration_ms: 200000,
    artists: [{ name: 'A' }, { name: 'B' }],
    album: { name: 'LP' },
  },
};

function setup(handler: (url: string, init: RequestInit) => Response, tokens?: SpotifyTokens) {
  const calls: { url: string; method: string; auth: string | null }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({
      url,
      method: init.method ?? 'GET',
      auth: new Headers(init.headers).get('Authorization'),
    });
    return handler(url, init);
  }) as Fetch;
  const auth = new SpotifyAuth(
    'client',
    'http://127.0.0.1:8787/spotify/callback',
    memoryFile(tokens ?? { accessToken: 'old', refreshToken: 'r1', expiresAt: 10 * 3600_000 }),
    fetchImpl,
    () => 3600_000,
  );
  const store = new Store();
  const started: string[] = [];
  const service = new SpotifyService(store, auth, new SpotifyClient(auth, fetchImpl), {
    onTrackStarted: (track) => started.push(track.title),
  });
  return { auth, store, service, calls, started };
}

describe('SpotifyAuth', () => {
  it('completes the PKCE login only for the state it issued', async () => {
    const { auth, calls } = setup(() =>
      json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 }),
    );
    const url = new URL(auth.loginUrl());
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    await expect(auth.handleCallback('code', 'forged')).rejects.toThrow();
    await auth.handleCallback('code', url.searchParams.get('state')!);
    expect(await auth.accessToken()).toBe('a');
    expect(calls.at(-1)?.url).toBe('https://accounts.spotify.com/api/token');
  });

  it('refreshes an expiring token once for concurrent callers', async () => {
    const { auth, calls } = setup(() => json({ access_token: 'new', expires_in: 3600 }), {
      accessToken: 'old',
      refreshToken: 'r1',
      expiresAt: 3600_000 + 5000,
    });
    expect(await Promise.all([auth.accessToken(), auth.accessToken()])).toEqual(['new', 'new']);
    expect(calls).toHaveLength(1);
  });
});

describe('SpotifyService', () => {
  it('publishes playback and reports a new track once', async () => {
    const { service, store, started } = setup(() => json(PLAYER));
    await service.refresh();
    await service.refresh();
    expect(store.state.spotify).toMatchObject({
      connected: true,
      track: { title: 'Song', artist: 'A, B', isPlaying: true },
      device: { name: 'MacBook', volume: 95, supportsVolume: true },
    });
    expect(started).toEqual(['Song']);
  });

  it('treats 204 as nothing playing', async () => {
    const { service, store } = setup(() => new Response(null, { status: 204 }));
    await service.refresh();
    expect(store.state.spotify).toMatchObject({ connected: true, track: null, device: null });
  });

  it('toggles, and clamps volume to 100', async () => {
    const { service, calls, store } = setup((url) =>
      url.includes('/me/player?') ? json(PLAYER) : new Response(null, { status: 204 }),
    );
    await service.refresh();
    expect(await service.execute('toggle')).toEqual({ ok: true });
    expect(calls.at(-1)).toMatchObject({
      method: 'PUT',
      url: 'https://api.spotify.com/v1/me/player/pause',
      auth: 'Bearer old',
    });
    expect(await service.execute('volumeUp')).toEqual({ ok: true, message: 'Volume 100' });
    expect(calls.at(-1)?.url).toContain('volume_percent=100');
    expect(store.state.spotify.device?.volume).toBe(100);
  });

  it('explains devices without remote volume and API errors', async () => {
    const noVolume = {
      ...PLAYER,
      device: { name: 'iPhone', volume_percent: null, supports_volume: false },
    };
    const { service } = setup((url) =>
      url.includes('/me/player?')
        ? json(noVolume)
        : json({ error: { status: 403, message: 'x', reason: 'PREMIUM_REQUIRED' } }, 403),
    );
    await service.refresh();
    expect(await service.execute('volumeDown')).toEqual({
      ok: false,
      message: 'iPhone has no remote volume',
    });
    expect(await service.execute('next')).toEqual({
      ok: false,
      message: 'Spotify Premium is required',
    });
  });

  it('retries once with a fresh token after 401', async () => {
    let first = true;
    const { service, calls } = setup((url) => {
      if (url.includes('api/token')) return json({ access_token: 'fresh', expires_in: 3600 });
      if (first) {
        first = false;
        return json({ error: { message: 'expired' } }, 401);
      }
      return json(PLAYER);
    });
    await service.refresh();
    expect(calls.map((call) => call.auth)).toEqual(['Bearer old', null, 'Bearer fresh']);
  });
});
