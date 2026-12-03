import { z } from 'zod';

export const TrackSchema = z.object({
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  durationMs: z.number(),
  progressMs: z.number(),
  isPlaying: z.boolean(),
});
export type Track = z.infer<typeof TrackSchema>;

export const SpotifyDeviceSchema = z.object({
  name: z.string(),
  volume: z.number().nullable(),
  supportsVolume: z.boolean(),
});
export type SpotifyDevice = z.infer<typeof SpotifyDeviceSchema>;

export const SpotifyStateSchema = z.object({
  /** False until the bridge holds valid Spotify credentials. */
  connected: z.boolean(),
  track: TrackSchema.nullable(),
  device: SpotifyDeviceSchema.nullable(),
  /** Time the playback values were read, epoch milliseconds. */
  updatedAt: z.number(),
});
export type SpotifyState = z.infer<typeof SpotifyStateSchema>;

export const SessionStatusSchema = z.enum(['idle', 'working', 'waiting']);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const AgentSessionSchema = z.object({
  id: z.string(),
  /** Agent program, e.g. "claude" or "codex". */
  agent: z.string(),
  /** Short name of the workspace the session works in. */
  project: z.string(),
  cwd: z.string(),
  status: SessionStatusSchema,
  /** Short description of the most recent event. */
  detail: z.string(),
  /** Whether input can be sent to the session's terminal. */
  controllable: z.boolean(),
  updatedAt: z.number(),
});
export type AgentSession = z.infer<typeof AgentSessionSchema>;

export const PROMPT_LIMITS = { max: 6, label: 40, text: 2000 } as const;

export const PromptSchema = z.object({
  id: z.string().min(1),
  label: z.string().trim().min(1).max(PROMPT_LIMITS.label),
  text: z.string().trim().min(1).max(PROMPT_LIMITS.text),
});
export type Prompt = z.infer<typeof PromptSchema>;

export const PromptListSchema = z.array(PromptSchema).max(PROMPT_LIMITS.max);

export const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const StepsStateSchema = z.object({
  date: DateSchema,
  steps: z.number().int().nonnegative(),
  updatedAt: z.number(),
});
export type StepsState = z.infer<typeof StepsStateSchema>;

export const JournalStateSchema = z.object({
  paused: z.boolean(),
  /** Time the last audio chunk arrived, epoch milliseconds; null if none this run. */
  lastAudioAt: z.number().nullable(),
  /** Speech recorded today, in seconds. */
  todaySpeechSec: z.number(),
  /** Segments waiting for transcription. */
  pending: z.number(),
  /** The most recent finished day that has a summary. */
  brief: z.object({ date: DateSchema, text: z.string() }).nullable(),
});
export type JournalState = z.infer<typeof JournalStateSchema>;

export const StateSchema = z.object({
  spotify: SpotifyStateSchema,
  sessions: z.array(AgentSessionSchema),
  prompts: PromptListSchema,
  steps: StepsStateSchema.nullable(),
  journal: JournalStateSchema,
});
export type State = z.infer<typeof StateSchema>;

export function emptyState(): State {
  return {
    spotify: { connected: false, track: null, device: null, updatedAt: 0 },
    sessions: [],
    prompts: [],
    steps: null,
    journal: { paused: false, lastAudioAt: null, todaySpeechSec: 0, pending: 0, brief: null },
  };
}
