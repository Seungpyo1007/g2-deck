import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, Server } from 'node:http';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  ClientMessageSchema,
  CommandSchema,
  DateSchema,
  PromptListSchema,
  decodeAudioChunk,
  localDate,
  type Command,
  type CommandResult,
  type ServerMessage,
} from '@g2-deck/protocol';
import type { AgentService } from './agents/service.ts';
import type { PromptStore } from './config.ts';
import type { JournalService } from './journal/service.ts';
import type { Timeline } from './journal/timeline.ts';
import type { SpotifyAuth } from './spotify/auth.ts';
import type { SpotifyService } from './spotify/service.ts';
import { ingestSteps } from './steps.ts';
import type { Store } from './store.ts';

export interface BridgeDeps {
  token: string;
  store: Store;
  prompts: PromptStore;
  spotifyAuth: SpotifyAuth;
  spotify: SpotifyService;
  agents: AgentService;
  journal: JournalService;
  timeline: Timeline;
}

const HEARTBEAT_MS = 20_000;
const AUDIO_FILE = /^[\w-]+\.(opus|wav)$/;

function sameToken(given: string | undefined | null, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function executeCommand(deps: BridgeDeps, command: Command): Promise<CommandResult> {
  switch (command.kind) {
    case 'spotify':
      return deps.spotify.execute(command.action);
    case 'agent.prompt': {
      const prompt = deps.store.state.prompts.find((item) => item.id === command.promptId);
      if (!prompt) return { ok: false, message: 'Unknown prompt' };
      const result = await deps.agents.sendPrompt(prompt, command.sessionId);
      if (result.ok) void deps.journal.note('agent', `Sent prompt "${prompt.label}"`, Date.now());
      return result;
    }
    case 'agent.respond':
      return deps.agents.respond(command.sessionId, command.decision);
    case 'journal.pause':
      await deps.journal.setPaused(command.paused);
      return { ok: true, message: command.paused ? 'Recording paused' : 'Recording resumed' };
    case 'walk.log': {
      const km = (command.distanceM / 1000).toFixed(2);
      const steps = command.steps !== undefined ? `, ${command.steps} steps` : '';
      await deps.journal.note(
        'walk',
        `Walked ${km} km${steps}`,
        command.startedAt,
        command.endedAt,
      );
      return { ok: true };
    }
  }
}

export function createApp(deps: BridgeDeps): Hono {
  const app = new Hono();

  app.use('*', cors({ origin: '*', allowHeaders: ['Authorization', 'Content-Type'] }));

  app.get('/health', (c) => c.json({ ok: true }));

  // Opened by Spotify's redirect in the browser, which cannot carry the access token. The login
  // it completes can only be started by an authenticated request.
  app.get('/spotify/callback', async (c) => {
    const code = c.req.query('code');
    const state = c.req.query('state');
    if (!code || !state)
      return c.text(`Spotify login failed: ${c.req.query('error') ?? 'no code'}`, 400);
    try {
      await deps.spotifyAuth.handleCallback(code, state);
    } catch (error) {
      return c.text(error instanceof Error ? error.message : 'Spotify login failed', 400);
    }
    void deps.spotify.refresh();
    return c.text('Spotify is connected. You can close this tab.');
  });

  app.use('*', async (c, next) => {
    const header = c.req.header('Authorization');
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!sameToken(bearer ?? c.req.query('token'), deps.token)) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    await next();
  });

  app.get('/state', (c) => c.json(deps.store.state));

  app.post('/command', async (c) => {
    const parsed = CommandSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, message: 'invalid command' }, 400);
    return c.json(await executeCommand(deps, parsed.data));
  });

  app.get('/prompts', (c) => c.json(deps.store.state.prompts));

  app.put('/prompts', async (c) => {
    const parsed = PromptListSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'invalid prompts' }, 400);
    }
    const ids = new Set(parsed.data.map((prompt) => prompt.id));
    if (ids.size !== parsed.data.length) return c.json({ error: 'prompt ids must be unique' }, 400);
    deps.prompts.save(parsed.data);
    deps.store.update((state) => (state.prompts = parsed.data));
    return c.json(parsed.data);
  });

  app.post('/hooks/claude', async (c) => {
    const error = deps.agents.handleHook(await c.req.json().catch(() => null));
    return error ? c.json({ error }, 400) : c.json({ ok: true });
  });

  app.post('/ingest/steps', async (c) => {
    // Automations differ in what they can send, so JSON, form fields and query all work.
    const contentType = c.req.header('Content-Type') ?? '';
    let body: unknown = c.req.query();
    if (contentType.includes('json')) body = await c.req.json().catch(() => null);
    else if (contentType.includes('form')) body = await c.req.parseBody().catch(() => null);
    const error = ingestSteps(deps.store, body);
    return error ? c.json({ error }, 400) : c.json({ ok: true });
  });

  app.get('/spotify/login', (c) => {
    if (!deps.spotifyAuth.configured) {
      return c.text('Set spotifyClientId in config.json or SPOTIFY_CLIENT_ID first.', 400);
    }
    return c.redirect(deps.spotifyAuth.loginUrl());
  });

  app.get('/journal', async (c) => c.json({ days: await deps.timeline.days() }));

  app.get('/journal/:date', async (c) => {
    const date = c.req.param('date') === 'today' ? localDate() : c.req.param('date');
    if (!DateSchema.safeParse(date).success) return c.json({ error: 'invalid date' }, 400);
    return c.json(await deps.timeline.day(date));
  });

  app.post('/journal/:date/summarize', async (c) => {
    const date = c.req.param('date');
    if (!DateSchema.safeParse(date).success) return c.json({ error: 'invalid date' }, 400);
    const error = await deps.journal.summarize(date);
    return error ? c.json({ error }, 500) : c.json(await deps.timeline.day(date));
  });

  app.get('/journal/:date/audio/:file', async (c) => {
    const { date, file } = c.req.param();
    if (!DateSchema.safeParse(date).success || !AUDIO_FILE.test(file)) {
      return c.json({ error: 'not found' }, 404);
    }
    try {
      const data = await readFile(join(deps.timeline.dayDir(date), 'audio', file));
      return c.body(data, 200, {
        'Content-Type': file.endsWith('.opus') ? 'audio/ogg' : 'audio/wav',
      });
    } catch {
      return c.json({ error: 'not found' }, 404);
    }
  });

  return app;
}

export interface RunningBridge {
  server: Server;
  close(): Promise<void>;
}

/** Starts the HTTP server and the WebSocket endpoint. */
export function startServer(
  deps: BridgeDeps,
  port: number,
  hostname = '127.0.0.1',
): Promise<RunningBridge> {
  const app = createApp(deps);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });

  const send = (socket: WebSocket, message: ServerMessage) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  };

  const broadcast = () => {
    const payload = JSON.stringify({
      type: 'state',
      state: deps.store.state,
    } satisfies ServerMessage);
    for (const socket of sockets.clients) {
      if (socket.readyState === socket.OPEN) socket.send(payload);
    }
  };
  const unsubscribe = deps.store.subscribe(broadcast);
  // A periodic snapshot lets clients tell a quiet bridge from a dead connection.
  const heartbeat = setInterval(broadcast, HEARTBEAT_MS);

  sockets.on('connection', (socket, request: IncomingMessage) => {
    const since = Date.now();
    const peer = request.headers['x-forwarded-for'] ?? request.socket.remoteAddress ?? '?';
    console.log(`[ws] ${stamp()} connected from ${String(peer)} (${sockets.clients.size} open)`);
    deps.spotify.addWatcher();
    send(socket, { type: 'state', state: deps.store.state });

    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
        // Copy: the journal keeps the samples after this buffer is reused.
        const chunk = decodeAudioChunk(new Uint8Array(bytes));
        if (chunk) deps.journal.ingest(chunk);
        return;
      }
      let json: unknown;
      try {
        json = JSON.parse(data.toString());
      } catch {
        return;
      }
      const parsed = ClientMessageSchema.safeParse(json);
      if (!parsed.success) {
        const id =
          typeof (json as { id?: unknown })?.id === 'string' ? (json as { id: string }).id : '';
        send(socket, { type: 'result', id, ok: false, message: 'invalid command' });
        return;
      }
      void executeCommand(deps, parsed.data.command)
        .catch((error): CommandResult => ({
          ok: false,
          message: error instanceof Error ? error.message : 'command failed',
        }))
        .then((result) => send(socket, { type: 'result', id: parsed.data.id, ...result }));
    });

    socket.on('close', (code) => {
      const minutes = ((Date.now() - since) / 60_000).toFixed(1);
      console.log(`[ws] ${stamp()} closed code=${code} after ${minutes} min`);
      deps.spotify.removeWatcher();
    });
    socket.on('error', () => socket.terminate());
  });

  return new Promise((resolve) => {
    const server = serve({ fetch: app.fetch, port, hostname }, () => {
      resolve({
        server,
        close: () =>
          new Promise<void>((done) => {
            unsubscribe();
            clearInterval(heartbeat);
            for (const socket of sockets.clients) socket.terminate();
            sockets.close();
            server.close(() => done());
          }),
      });
    }) as Server;

    server.on('upgrade', (request: IncomingMessage, socket, head) => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws' || !sameToken(url.searchParams.get('token'), deps.token)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      sockets.handleUpgrade(request, socket, head, (client) =>
        sockets.emit('connection', client, request),
      );
    });
  });
}

function stamp(): string {
  return new Date().toLocaleString('sv-SE');
}
