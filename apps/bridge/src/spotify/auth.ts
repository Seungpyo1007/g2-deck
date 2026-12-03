import { createHash, randomBytes } from 'node:crypto';
import type { JsonFile } from '../config.ts';

export const SPOTIFY_SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
];

const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';

export interface SpotifyTokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

export type Fetch = typeof fetch;

/** Authorization Code flow with PKCE. Tokens are persisted so login happens once. */
export class SpotifyAuth {
  private tokens: SpotifyTokens | undefined;
  private pending: { state: string; verifier: string } | undefined;
  private refreshing: Promise<string> | undefined;

  constructor(
    private readonly clientId: string,
    private readonly redirectUri: string,
    private readonly file: JsonFile<SpotifyTokens>,
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = file.read();
  }

  get configured(): boolean {
    return this.clientId !== '';
  }

  get connected(): boolean {
    return this.tokens !== undefined;
  }

  loginUrl(): string {
    const verifier = randomBytes(48).toString('base64url');
    const state = randomBytes(16).toString('base64url');
    this.pending = { state, verifier };
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: this.redirectUri,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: SPOTIFY_SCOPES.join(' '),
      state,
    });
    return `${AUTHORIZE_URL}?${params}`;
  }

  async handleCallback(code: string, state: string): Promise<void> {
    if (!this.pending || this.pending.state !== state) {
      throw new Error('Login was not started from this bridge, or it expired. Start again.');
    }
    const { verifier } = this.pending;
    this.pending = undefined;
    const response = await this.requestToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri,
      client_id: this.clientId,
      code_verifier: verifier,
    });
    if (!response.refresh_token) throw new Error('Spotify did not return a refresh token.');
    this.store(response, response.refresh_token);
  }

  /** A valid access token, refreshed when it is about to expire. */
  async accessToken(forceRefresh = false): Promise<string> {
    if (!this.tokens) throw new Error('Spotify is not connected.');
    if (!forceRefresh && this.tokens.expiresAt - this.now() > 60_000) {
      return this.tokens.accessToken;
    }
    this.refreshing ??= this.refresh().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private async refresh(): Promise<string> {
    const current = this.tokens!;
    const response = await this.requestToken({
      grant_type: 'refresh_token',
      refresh_token: current.refreshToken,
      client_id: this.clientId,
    });
    this.store(response, response.refresh_token ?? current.refreshToken);
    return this.tokens!.accessToken;
  }

  private store(response: TokenResponse, refreshToken: string): void {
    this.tokens = {
      accessToken: response.access_token,
      refreshToken,
      expiresAt: this.now() + response.expires_in * 1000,
    };
    this.file.write(this.tokens);
  }

  private async requestToken(body: Record<string, string>): Promise<TokenResponse> {
    const response = await this.fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
    });
    if (!response.ok) {
      const text = await response.text();
      // A revoked refresh token cannot recover; drop it so the UI asks for a new login.
      if (body.grant_type === 'refresh_token' && response.status === 400) this.tokens = undefined;
      throw new Error(`Spotify token request failed (${response.status}): ${text.slice(0, 200)}`);
    }
    return (await response.json()) as TokenResponse;
  }
}
