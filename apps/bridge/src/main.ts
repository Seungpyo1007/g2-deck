import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InputRouter } from './agents/input.ts';
import { OrcaCli, OrcaSource } from './agents/orca.ts';
import { AgentService, type AgentBackend } from './agents/service.ts';
import { SessionTracker } from './agents/sessions.ts';
import { Tmux } from './agents/tmux.ts';
import { JsonFile, PromptStore, configDir, loadConfig } from './config.ts';
import { run } from './exec.ts';
import { JournalService } from './journal/service.ts';
import { WhisperCpp } from './journal/stt.ts';
import { CommandSummarizer } from './journal/summary.ts';
import { Timeline } from './journal/timeline.ts';
import { SpotifyAuth, type SpotifyTokens } from './spotify/auth.ts';
import { SpotifyClient } from './spotify/client.ts';
import { SpotifyService } from './spotify/service.ts';
import { startServer } from './server.ts';
import { Store } from './store.ts';

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const dir = configDir();
const config = loadConfig(dir);
const store = new Store();

const prompts = new PromptStore(dir);
store.update((state) => (state.prompts = prompts.load()));

const timeline = new Timeline(config.journal.dir);
const journal = new JournalService(
  store,
  timeline,
  new WhisperCpp(
    config.journal.whisperBin,
    config.journal.whisperModel,
    config.journal.language,
    run,
  ),
  new CommandSummarizer(config.journal.summarizer, run),
  { ffmpegBin: config.journal.ffmpegBin, summaryHour: config.journal.summaryHour, run },
);

const spotifyAuth = new SpotifyAuth(
  config.spotifyClientId,
  `http://127.0.0.1:${config.port}/spotify/callback`,
  new JsonFile<SpotifyTokens>(join(dir, 'spotify.json')),
);
const spotify = new SpotifyService(store, spotifyAuth, new SpotifyClient(spotifyAuth), {
  onTrackStarted: (track) =>
    void journal.note('music', `${track.title} - ${track.artist}`, Date.now()),
});

const tmux = new Tmux(config.tmuxBin, run);
const orca = new OrcaCli(config.agents.orcaBin, run);
const useOrca =
  config.agents.source === 'orca' || (config.agents.source === 'auto' && (await orca.available()));
const backend: AgentBackend = useOrca
  ? { kind: 'orca', source: new OrcaSource(orca, { idleHours: config.agents.idleHours }) }
  : { kind: 'hooks', tracker: new SessionTracker(), tmux };
const agents = new AgentService(store, backend, new InputRouter(tmux, orca), {
  onNote: (text, at) => void journal.note('agent', text, at),
});

await journal.start();
agents.start();
const bridge = await startServer(
  { token: config.token, store, prompts, spotifyAuth, spotify, agents, journal, timeline },
  config.port,
);

const local = `http://127.0.0.1:${config.port}`;
console.log(`G2 Deck bridge listening on ${local}`);
console.log(`  config   ${dir}`);
console.log(`  journal  ${config.journal.dir}`);
console.log(`  token    ${config.token}`);
console.log(`  agents   ${useOrca ? 'Orca' : 'Claude Code hooks'}`);
if (!spotifyAuth.configured) {
  console.log('  spotify  not configured (set SPOTIFY_CLIENT_ID)');
} else if (!spotifyAuth.connected) {
  console.log(`  spotify  log in at ${local}/spotify/login?token=${config.token}`);
}

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  agents.stop();
  await journal.stop();
  await bridge.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
