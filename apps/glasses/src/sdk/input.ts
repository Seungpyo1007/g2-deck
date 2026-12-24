import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk';

export type InputEvent =
  /** `index` and `name` identify the selected item when a list captures input. */
  | { kind: 'tap'; index?: number; name?: string }
  | { kind: 'doubleTap' }
  /** A swipe hit the top / bottom boundary of the capturing container. */
  | { kind: 'top' }
  | { kind: 'bottom' }
  | { kind: 'longPress' }
  | { kind: 'foreground' }
  | { kind: 'background' };

function fromType(type: OsEventTypeList | undefined): InputEvent | null {
  switch (type) {
    // The SDK drops the numeric value 0, so a missing type is a click.
    case undefined:
    case OsEventTypeList.CLICK_EVENT:
      return { kind: 'tap' };
    case OsEventTypeList.DOUBLE_CLICK_EVENT:
      return { kind: 'doubleTap' };
    case OsEventTypeList.SCROLL_TOP_EVENT:
      return { kind: 'top' };
    case OsEventTypeList.SCROLL_BOTTOM_EVENT:
      return { kind: 'bottom' };
    case OsEventTypeList.LONG_PRESS_EVENT:
      return { kind: 'longPress' };
    case OsEventTypeList.FOREGROUND_ENTER_EVENT:
      return { kind: 'foreground' };
    case OsEventTypeList.FOREGROUND_EXIT_EVENT:
      return { kind: 'background' };
    default:
      return null;
  }
}

/** Converts an SDK event into an app input event, or null when it is not user input. */
export function normalizeInput(event: EvenHubEvent): InputEvent | null {
  if (event.listEvent) {
    const input = fromType(event.listEvent.eventType);
    if (input?.kind === 'tap') {
      // The index is omitted for the first item.
      return {
        kind: 'tap',
        index: event.listEvent.currentSelectItemIndex ?? 0,
        name: event.listEvent.currentSelectItemName,
      };
    }
    return input;
  }
  if (event.textEvent) return fromType(event.textEvent.eventType);
  if (event.sysEvent) {
    // IMU samples also arrive as system events.
    if (event.sysEvent.imuData) return null;
    return fromType(event.sysEvent.eventType);
  }
  return null;
}

/** The firmware can report one physical gesture twice in quick succession. */
export class DuplicateFilter {
  private lastKind = '';
  private lastAt = -Infinity;

  constructor(private readonly windowMs = 120) {}

  accept(event: InputEvent, nowMs: number): boolean {
    const duplicate = event.kind === this.lastKind && nowMs - this.lastAt < this.windowMs;
    this.lastKind = event.kind;
    this.lastAt = nowMs;
    return !duplicate;
  }
}

export const TAP_WINDOW_MS = 450;
const SLEEP_TAPS = 3;

/**
 * The firmware reports single and double taps only, so triple taps are counted here. Taps are held
 * for a short window; three taps within it become `sleep`, otherwise the held tap or double tap is
 * passed on. Any other gesture passes on the held one first.
 */
export class TapCounter {
  private count = 0;
  private held: InputEvent | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly emit: (event: InputEvent | { kind: 'sleep' }) => void,
    private readonly windowMs = TAP_WINDOW_MS,
  ) {}

  push(event: InputEvent): void {
    if (event.kind !== 'tap' && event.kind !== 'doubleTap') {
      this.flush();
      this.emit(event);
      return;
    }
    clearTimeout(this.timer);
    this.count += event.kind === 'tap' ? 1 : 2;
    if (this.count >= SLEEP_TAPS) {
      this.reset();
      this.emit({ kind: 'sleep' });
      return;
    }
    // Two separate taps in the window count as a double tap.
    this.held = this.count === 1 ? event : { kind: 'doubleTap' };
    this.timer = setTimeout(() => this.flush(), this.windowMs);
  }

  private flush(): void {
    const held = this.held;
    this.reset();
    if (held) this.emit(held);
  }

  private reset(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.count = 0;
    this.held = null;
  }
}
