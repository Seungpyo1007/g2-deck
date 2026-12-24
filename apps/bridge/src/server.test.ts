import { mkdtempSync, rmSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { encodeAudioChunk, localDate, type ServerMessage, type State } from '@g2-deck/protocol';
import { InputRouter } from './agents/input.ts';
import { OrcaCli } from './agents/orca.ts';
import { AgentService } from './agents/service.ts';
import { SessionTracker } from './agents/sessions.ts';
import { Tmux } from './agents/tmux.ts';
import { JsonFile, PromptStore } from './config.ts';
import type { Run } from './exec.ts';
import { JournalService } from './journal/service.ts';
import type { Transcriber } from './journal/stt.ts';
import { Timeline } from './journal/timeline.ts';
import { SpotifyAuth, type SpotifyTokens } from './spotify/auth.ts';
import { SpotifyClient } from './spotify/client.ts';
import { SpotifyService } from './spotify/service.ts';
import { startServer, type RunningBridge } from './server.ts';
import { Store } from './store.ts';

const TOKEN = 'test-token';
const dir = mkdtempSync(join(tmpdir(), 'g2deck-'));
const commands: string[][] = [];
const run: Run = async (command, args) => {
  commands.push([command, ...args]);
  // No ffmpeg in tests: the archive stays as WAV.
  return { code: command === 'ffmpeg' ? 127 : 0, stdout: '', stderr: '' };
};
const transcriber: Transcriber = {
  available: async () => true,
  transcribe: async () => [{ fromMs: 0, toMs: 1500, text: 'hello from the test' }],
};

let bridge: RunningBridge;
let base: string;
let journal: JournalService;
const store = new Store();

async function api(path: string, init: RequestInit = {}, token: string | null = TOKEN) {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body) headers.set('Content-Type', 'application/json');
  return fetch(base + path, { ...init, headers });
}

function connect(): Promise<{ socket: WebSocket; next: () => Promise<ServerMessage> }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${base.replace('http', 'ws')}/ws?token=${TOKEN}`);
    const inbox: ServerMessage[] = [];
    const waiters: ((message: ServerMessage) => void)[] = [];
    socket.on('message', (data) => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      const waiter = waiters.shift();
      if (waiter) waiter(message);
      else inbox.push(message);
    });
    const next = () =>
      new Promise<ServerMessage>((done) => {
        const queued = inbox.shift();
        if (queued) done(queued);
        else waiters.push(done);
      });
    socket.on('open', () => resolve({ socket, next }));
    socket.on('error', reject);
  });
}

async function until(check: () => boolean | Promise<boolean>, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

beforeAll(async () => {
  const prompts = new PromptStore(dir);
  store.update((state) => (state.prompts = prompts.load()));
  const timeline = new Timeline(join(dir, 'journal'));
  journal = new JournalService(
    store,
    timeline,
    transcriber,
    { summarize: async () => ({ brief: 'A quiet day.', details: '## Day' }) },
    { ffmpegBin: 'ffmpeg', summaryHour: 4, run },
  );
  const spotifyAuth = new SpotifyAuth(
    '',
    'http://x/cb',
    new JsonFile<SpotifyTokens>(join(dir, 'spotify.json')),
  );
  const spotify = new SpotifyService(store, spotifyAuth, new SpotifyClient(spotifyAuth));
  const tmux = new Tmux('tmux', run, async () => undefined);
  const agents = new AgentService(
    store,
    { kind: 'hooks', tracker: new SessionTracker(), tmux },
    new InputRouter(tmux, new OrcaCli('orca', run)),
  );
  bridge = await startServer(
    { token: TOKEN, store, prompts, spotifyAuth, spotify, agents, journal, timeline },
    0,
  );
  base = `http://127.0.0.1:${(bridge.server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await bridge.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('bridge server', () => {
  it('requires the token everywhere except /health', async () => {
    expect((await api('/health', {}, null)).status).toBe(200);
    expect((await api('/state', {}, null)).status).toBe(401);
    expect((await api('/state', {}, 'wrong')).status).toBe(401);
    expect((await api('/state')).status).toBe(200);
    expect((await fetch(`${base}/state?token=${TOKEN}`)).status).toBe(200);
    await expect(
      new Promise((resolve, reject) => {
        const socket = new WebSocket(`${base.replace('http', 'ws')}/ws?token=nope`);
        socket.on('open', resolve);
        socket.on('error', reject);
      }),
    ).rejects.toThrow();
  });

  it('sends a snapshot on connect and pushes hook-driven changes', async () => {
    const { socket, next } = await connect();
    const first = await next();
    expect(first.type).toBe('state');
    expect((first as { state: State }).state.prompts.length).toBeGreaterThan(0);

    const hook = {
      hook_event_name: 'UserPromptSubmit',
      session_id: 'abc',
      cwd: '/w/shop',
      prompt: 'hi',
      tmux_pane: '%7',
    };
    expect(
      (await api('/hooks/claude', { method: 'POST', body: JSON.stringify(hook) })).status,
    ).toBe(200);
    let message = await next();
    while (message.type !== 'state' || message.state.sessions.length === 0) message = await next();
    expect(message.state.sessions[0]).toMatchObject({
      project: 'shop',
      status: 'working',
      controllable: true,
    });
    socket.close();
  });

  it('types a prompt into the session pane over the websocket', async () => {
    const { socket, next } = await connect();
    await next();
    commands.length = 0;
    const promptId = store.state.prompts[0]!.id;
    socket.send(
      JSON.stringify({ type: 'command', id: 'c1', command: { kind: 'agent.prompt', promptId } }),
    );
    let message = await next();
    while (message.type !== 'result') message = await next();
    expect(message).toMatchObject({ id: 'c1', ok: true, message: 'Sent to shop' });
    expect(commands[0]).toEqual([
      'tmux',
      'send-keys',
      '-t',
      '%7',
      '-l',
      '--',
      store.state.prompts[0]!.text,
    ]);
    expect(commands[1]).toEqual(['tmux', 'send-keys', '-t', '%7', 'Enter']);

    socket.send(JSON.stringify({ type: 'command', id: 'c2', command: { kind: 'nope' } }));
    message = await next();
    while (message.type !== 'result') message = await next();
    expect(message).toMatchObject({ id: 'c2', ok: false });
    socket.close();
  });

  it('validates prompt updates', async () => {
    const tooMany = Array.from({ length: 7 }, (_, i) => ({ id: `${i}`, label: 'l', text: 't' }));
    expect((await api('/prompts', { method: 'PUT', body: JSON.stringify(tooMany) })).status).toBe(
      400,
    );
    const duplicate = [
      { id: 'a', label: 'l', text: 't' },
      { id: 'a', label: 'm', text: 'u' },
    ];
    expect((await api('/prompts', { method: 'PUT', body: JSON.stringify(duplicate) })).status).toBe(
      400,
    );
    const ok = [{ id: 'a', label: 'Deploy', text: 'Deploy to staging.' }];
    expect((await api('/prompts', { method: 'PUT', body: JSON.stringify(ok) })).status).toBe(200);
    expect(store.state.prompts).toEqual(ok);
  });

  it('accepts steps as JSON or query parameters', async () => {
    expect(
      (await api('/ingest/steps', { method: 'POST', body: JSON.stringify({ steps: 4321 }) }))
        .status,
    ).toBe(200);
    expect(store.state.steps).toMatchObject({ date: localDate(), steps: 4321 });
    expect((await api('/ingest/steps?steps=5000&date=2026-12-01', { method: 'POST' })).status).toBe(
      200,
    );
    expect(store.state.steps).toMatchObject({ date: '2026-12-01', steps: 5000 });
    expect(
      (await api('/ingest/steps', { method: 'POST', body: JSON.stringify({ steps: -1 }) })).status,
    ).toBe(400);
  });

  it('turns uploaded audio into a timeline entry with archived audio', async () => {
    const { socket, next } = await connect();
    await next();
    const startMs = Date.now() - 2000;
    for (let i = 0; i < 4; i++) {
      socket.send(
        encodeAudioChunk({
          source: 'phone',
          startMs: startMs + i * 500,
          pcm: new Uint8Array(16000).fill(3),
        }),
      );
    }
    await until(() => store.state.journal.lastAudioAt !== null);
    // Pausing closes the open segment, which stores and transcribes it.
    expect(
      (
        await api('/command', {
          method: 'POST',
          body: JSON.stringify({ kind: 'journal.pause', paused: true }),
        })
      ).status,
    ).toBe(200);

    const today = localDate(startMs);
    const day = async () =>
      (await (await api(`/journal/${today}`)).json()) as {
        entries: { text: string; audio?: string; type: string; source?: string }[];
      };
    await until(async () => (await day()).entries.some((entry) => entry.type === 'speech'));
    const entry = (await day()).entries.find((item) => item.type === 'speech')!;
    expect(entry).toMatchObject({ text: 'hello from the test', source: 'phone' });
    expect(entry.audio).toMatch(/^audio\/\d{6}\.wav$/);

    const audio = await api(`/journal/${today}/${entry.audio}`);
    expect(audio.status).toBe(200);
    expect((await audio.arrayBuffer()).byteLength).toBe(44 + 64000);
    expect((await api(`/journal/${today}/audio/..%2F..%2Fconfig.json`)).status).toBe(404);
    await until(async () => (await readdir(join(dir, 'journal', today, 'pending'))).length === 0);
    expect(store.state.journal.paused).toBe(true);
    socket.close();
  });

  it('summarises a day on request and lists days', async () => {
    const today = localDate();
    const response = await api(`/journal/${today}/summarize`, { method: 'POST' });
    expect(await response.json()).toMatchObject({ brief: 'A quiet day.', summary: '## Day' });
    expect(await (await api('/journal')).json()).toEqual({ days: [today] });
    expect((await api('/journal/not-a-date')).status).toBe(400);
  });
});
