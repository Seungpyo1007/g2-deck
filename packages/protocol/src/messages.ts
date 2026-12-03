import { z } from 'zod';
import { DateSchema, StateSchema } from './state.ts';

export const SpotifyActionSchema = z.enum(['toggle', 'next', 'previous', 'volumeUp', 'volumeDown']);
export type SpotifyAction = z.infer<typeof SpotifyActionSchema>;

export const CommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('spotify'), action: SpotifyActionSchema }),
  z.object({
    kind: z.literal('claude.prompt'),
    promptId: z.string(),
    /** Defaults to the most recently active controllable session. */
    sessionId: z.string().optional(),
  }),
  z.object({
    kind: z.literal('claude.respond'),
    sessionId: z.string(),
    decision: z.enum(['approve', 'deny']),
  }),
  z.object({ kind: z.literal('journal.pause'), paused: z.boolean() }),
  z.object({
    kind: z.literal('walk.log'),
    startedAt: z.number(),
    endedAt: z.number(),
    distanceM: z.number().nonnegative(),
    steps: z.number().int().nonnegative().optional(),
  }),
]);
export type Command = z.infer<typeof CommandSchema>;

export const ClientMessageSchema = z.object({
  type: z.literal('command'),
  id: z.string(),
  command: CommandSchema,
});
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

export const CommandResultSchema = z.object({
  ok: z.boolean(),
  message: z.string().optional(),
});
export type CommandResult = z.infer<typeof CommandResultSchema>;

export const ServerMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('state'), state: StateSchema }),
  z.object({
    type: z.literal('result'),
    id: z.string(),
    ok: z.boolean(),
    message: z.string().optional(),
  }),
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

export const StepsIngestSchema = z.object({
  date: DateSchema.optional(),
  steps: z.coerce.number().int().nonnegative(),
});

export const TimelineTypeSchema = z.enum(['speech', 'music', 'claude', 'walk']);
export type TimelineType = z.infer<typeof TimelineTypeSchema>;

export const TimelineEntrySchema = z.object({
  /** ISO 8601 with offset. */
  start: z.string(),
  end: z.string(),
  type: TimelineTypeSchema,
  text: z.string(),
  source: z.enum(['glasses', 'phone']).optional(),
  /** Path of the audio file relative to the day directory. */
  audio: z.string().optional(),
  /** Offset of this entry inside the audio file. */
  offsetMs: z.number().optional(),
});
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>;

export const JournalDaySchema = z.object({
  date: DateSchema,
  entries: z.array(TimelineEntrySchema),
  summary: z.string().nullable(),
  brief: z.string().nullable(),
});
export type JournalDay = z.infer<typeof JournalDaySchema>;
