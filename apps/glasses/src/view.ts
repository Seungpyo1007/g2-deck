import type { Command, State } from '@g2-deck/protocol';
import type { LinkStatus } from './net/connection.ts';
import type { RecorderStatus } from './recorder/recorder.ts';
import type { InputEvent } from './sdk/input.ts';
import type { Power } from './screens/layout.ts';
import type { Page } from './sdk/page.ts';
import type { WalkSnapshot } from './walk.ts';

/** Everything a screen needs to draw itself. */
export interface View {
  link: LinkStatus;
  remote: State;
  walk: WalkSnapshot;
  recorder: RecorderStatus;
  /** Short-lived message, e.g. the outcome of a command. Empty when there is none. */
  flash: string;
  /** Battery of the glasses and the ring, for whichever has reported it. */
  power: Power;
  /** Session that prompts are sent to, chosen by the wearer; null follows the most recent one. */
  targetId: string | null;
  now: number;
}

export interface Nav {
  push(screen: Screen): void;
  pop(): void;
  /** Shows the system exit dialog. */
  exit(): void;
  flash(message: string): void;
  /** Redraws after a screen changed its own state, e.g. moved its cursor. */
  refresh(): void;
  /** Sends a command to the bridge and flashes the outcome. */
  send(command: Command): Promise<void>;
  view(): View;
  toggleWalk(): void;
  /** Retries the bridge connection now. */
  reconnect(): void;
  /** Sets the session prompts go to. */
  setTarget(sessionId: string): void;
  /** Fetches a day of the journal from the bridge. */
  journalDay(date: string): Promise<import('@g2-deck/protocol').JournalDay | null>;
}

export interface Screen {
  render(view: View): Page;
  onInput(event: InputEvent, nav: Nav): void;
}
