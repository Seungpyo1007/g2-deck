import type { EvenAppBridge } from '@evenrealities/even_hub_sdk';

export interface Settings {
  /** Bridge origin, e.g. https://my-mac.my-tailnet.ts.net */
  url: string;
  token: string;
  /** Master switch for the journal recorder. */
  record: boolean;
  /** Date (YYYY-MM-DD) of the last morning brief shown. */
  briefSeen: string;
  /** Names of sessions kept off the glasses. */
  hidden: string[];
}

const KEY = 'g2deck.settings';

export function normalizeUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, '');
  if (trimmed === '') return '';
  return /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function defaults(): Settings {
  // Query parameters make it easy to point a simulator or dev build at a bridge.
  const query = new URLSearchParams(location.search);
  return {
    url: normalizeUrl(query.get('bridge') ?? __BRIDGE_ORIGIN__),
    token: query.get('token') ?? '',
    record: false,
    briefSeen: '',
    hidden: [],
  };
}

/**
 * Settings are kept in the Even app's storage, which survives app restarts. Browser storage is a
 * fallback for running outside the Even app.
 */
export class SettingsStore {
  value: Settings = defaults();
  private bridge: EvenAppBridge | undefined;

  async load(bridge?: EvenAppBridge): Promise<Settings> {
    this.bridge = bridge;
    let raw = '';
    try {
      raw = (await bridge?.getLocalStorage(KEY)) ?? '';
    } catch {
      raw = '';
    }
    if (!raw) {
      try {
        raw = localStorage.getItem(KEY) ?? '';
      } catch {
        raw = '';
      }
    }
    if (raw) {
      try {
        const stored = JSON.parse(raw) as Partial<Settings>;
        const base = defaults();
        this.value = {
          ...base,
          ...stored,
          // An explicit query parameter wins over what was stored.
          url: new URLSearchParams(location.search).has('bridge')
            ? base.url
            : (stored.url ?? base.url),
          token: new URLSearchParams(location.search).has('token')
            ? base.token
            : (stored.token ?? base.token),
        };
      } catch {
        // Corrupt settings fall back to defaults.
      }
    }
    return this.value;
  }

  async update(patch: Partial<Settings>): Promise<void> {
    this.value = { ...this.value, ...patch };
    const raw = JSON.stringify(this.value);
    try {
      localStorage.setItem(KEY, raw);
    } catch {
      // Storage can be unavailable in private contexts.
    }
    try {
      await this.bridge?.setLocalStorage(KEY, raw);
    } catch (error) {
      console.warn('[settings] could not save:', error);
    }
  }
}
