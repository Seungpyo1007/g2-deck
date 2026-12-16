import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { PromptListSchema, type Prompt } from '@g2-deck/protocol';

export interface JournalConfig {
  dir: string;
  /** Language code passed to the speech-to-text engine, or "auto". */
  language: string;
  whisperBin: string;
  whisperModel: string;
  ffmpegBin: string;
  /** Command that reads a timeline on stdin and prints the summary. The instruction is appended. */
  summarizer: string[];
  /** Local hour after which the previous day is summarised. */
  summaryHour: number;
}

export interface AgentsConfig {
  /**
   * Where sessions come from: `orca` asks the Orca app, `hooks` listens to Claude Code hooks,
   * `auto` uses Orca when it is running and hooks otherwise.
   */
  source: 'auto' | 'orca' | 'hooks';
  orcaBin: string;
  /** Orca sessions idle for longer than this are not listed; 0 lists them all. */
  idleHours: number;
}

export interface Config {
  port: number;
  token: string;
  spotifyClientId: string;
  tmuxBin: string;
  agents: AgentsConfig;
  journal: JournalConfig;
}

export function configDir(): string {
  return process.env.G2DECK_CONFIG_DIR ?? join(homedir(), '.config', 'g2-deck');
}

function firstExisting(candidates: string[], fallback: string): string {
  return candidates.find((path) => existsSync(path)) ?? fallback;
}

function defaults(dir: string): Config {
  return {
    port: 8787,
    token: '',
    spotifyClientId: '',
    tmuxBin: firstExisting(
      ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux', '/usr/bin/tmux'],
      'tmux',
    ),
    agents: { source: 'auto', orcaBin: 'orca', idleHours: 24 },
    journal: {
      dir: join(homedir(), 'G2Deck', 'journal'),
      language: 'auto',
      whisperBin: 'whisper-cli',
      whisperModel: join(dir, 'models', 'ggml-large-v3-turbo.bin'),
      ffmpegBin: 'ffmpeg',
      summarizer: ['claude', '-p', '--settings', '{"disableAllHooks":true}'],
      summaryHour: 4,
    },
  };
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

function writePrivate(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

/** Load config.json, fill in defaults, and create the access token on first run. */
export function loadConfig(dir: string = configDir()): Config {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'config.json');
  const base = defaults(dir);
  const stored = (readJson(path) ?? {}) as Partial<Config>;
  const config: Config = {
    ...base,
    ...stored,
    agents: { ...base.agents, ...(stored.agents ?? {}) },
    journal: { ...base.journal, ...(stored.journal ?? {}) },
  };

  if (!config.token) {
    config.token = randomBytes(24).toString('base64url');
    writePrivate(path, { ...stored, token: config.token });
  }

  if (process.env.G2DECK_PORT) config.port = Number(process.env.G2DECK_PORT);
  if (process.env.SPOTIFY_CLIENT_ID) config.spotifyClientId = process.env.SPOTIFY_CLIENT_ID;
  if (process.env.G2DECK_JOURNAL_DIR) config.journal.dir = process.env.G2DECK_JOURNAL_DIR;
  return config;
}

const DEFAULT_PROMPTS: Prompt[] = [
  { id: 'continue', label: 'Continue', text: 'Continue.' },
  { id: 'status', label: 'Status', text: 'Summarize what you have done so far in three lines.' },
  { id: 'tests', label: 'Run tests', text: 'Run the tests and fix any failures.' },
];

export class PromptStore {
  private readonly path: string;

  constructor(dir: string = configDir()) {
    this.path = join(dir, 'prompts.json');
  }

  load(): Prompt[] {
    if (!existsSync(this.path)) {
      this.save(DEFAULT_PROMPTS);
      return DEFAULT_PROMPTS;
    }
    const parsed = PromptListSchema.safeParse(readJson(this.path));
    if (!parsed.success) console.warn(`[config] ignoring invalid ${this.path}`);
    return parsed.success ? parsed.data : [];
  }

  save(prompts: Prompt[]): void {
    writePrivate(this.path, prompts);
  }
}

export class JsonFile<T> {
  constructor(private readonly path: string) {}

  read(): T | undefined {
    return readJson(this.path) as T | undefined;
  }

  write(value: T): void {
    writePrivate(this.path, value);
  }
}
