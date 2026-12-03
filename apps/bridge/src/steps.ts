import { StepsIngestSchema, localDate } from '@g2-deck/protocol';
import type { Store } from './store.ts';

/** Records a step count pushed by a phone automation. Returns an error message, or null. */
export function ingestSteps(store: Store, body: unknown, now: number = Date.now()): string | null {
  const parsed = StepsIngestSchema.safeParse(body);
  if (!parsed.success) return 'expected { "steps": number, "date"?: "YYYY-MM-DD" }';
  const date = parsed.data.date ?? localDate(now);
  store.update((state) => {
    state.steps = { date, steps: parsed.data.steps, updatedAt: now };
  });
  return null;
}
