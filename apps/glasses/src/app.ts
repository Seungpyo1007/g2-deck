import type { DeviceStatus, EvenAppBridge, EvenHubEvent } from '@evenrealities/even_hub_sdk';
import { emptyState, localDate, truncate, type Command, type JournalDay } from '@g2-deck/protocol';
import type { Connection } from './net/connection.ts';
import type { SettingsStore } from './net/settings.ts';
import type { Recorder } from './recorder/recorder.ts';
import { homeScreen } from './screens/home.ts';
import { readerScreen } from './screens/reader.ts';
import { resolveTarget, withoutHidden } from './screens/target.ts';
import { DuplicateFilter, TapCounter, normalizeInput, type InputEvent } from './sdk/input.ts';
import { SCREEN, type Page } from './sdk/page.ts';
import type { Renderer } from './sdk/renderer.ts';
import type { Nav, Screen, View } from './view.ts';
import type { WalkTracker } from './walk.ts';

const FLASH_MS = 3000;
/** Flash messages share a line with other text, so they are kept to one line. */
const FLASH_CHARS = 44;

/** Shown while asleep: nothing is lit. One empty container still captures input to wake. */
const SLEEP_PAGE: Page = {
  texts: [{ name: 'input', x: 0, y: 0, width: SCREEN.width, height: SCREEN.height, content: ' ' }],
  capture: 'input',
};

export interface AppDeps {
  bridge: EvenAppBridge;
  renderer: Renderer;
  connection: Connection;
  settings: SettingsStore;
  recorder: Recorder;
  walk: WalkTracker;
}

/** The glasses UI: a stack of screens, redrawn whenever anything they show changes. */
export class App implements Nav {
  private readonly stack: Screen[] = [homeScreen()];
  private readonly filter = new DuplicateFilter();
  private readonly taps = new TapCounter((input) => this.onInput(input));
  private asleep = false;
  private flashText = '';
  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  private wearing: boolean | undefined;
  private readonly power: View['power'] = { glasses: null, ring: null };
  private glassesSn: string | undefined;
  private readonly seenDevices = new Set<string>();
  private briefOffered = false;
  private targetId: string | null = null;

  constructor(private readonly deps: AppDeps) {}

  start(): void {
    const { bridge, connection, recorder, walk } = this.deps;
    connection.onChange = () => this.onRemoteChange();
    recorder.onChange = () => this.draw();
    walk.onChange = () => this.draw();

    bridge.onEvenHubEvent((event) => this.onSdkEvent(event));
    bridge.onDeviceStatusChanged((status) => this.onDeviceStatus(status));
    void bridge
      .getDeviceInfo()
      .then((info) => {
        if (!info?.isGlasses()) return;
        this.glassesSn = info.sn;
        this.onDeviceStatus(info.status);
      })
      .catch(() => undefined);

    // Keeps the clock, track position and walk timer moving.
    setInterval(() => this.draw(), 1000);
    this.draw();
  }

  // --- Nav ---

  push(screen: Screen): void {
    this.stack.push(screen);
    this.clearFlash();
    this.draw();
  }

  pop(): void {
    if (this.stack.length > 1) this.stack.pop();
    this.clearFlash();
    this.draw();
  }

  exit(): void {
    void this.deps.bridge.shutDownPageContainer(1);
  }

  flash(message: string): void {
    clearTimeout(this.flashTimer);
    this.flashText = truncate(message.replace(/\s+/g, ' '), FLASH_CHARS);
    if (message) this.flashTimer = setTimeout(() => this.flash(''), FLASH_MS);
    this.draw();
  }

  refresh(): void {
    this.draw();
  }

  async send(command: Command): Promise<void> {
    const result = await this.deps.connection.send(command);
    this.flash(result.message ?? (result.ok ? 'Done' : 'Failed'));
  }

  view(): View {
    const { connection, walk, recorder } = this.deps;
    return {
      link: connection.status,
      remote: this.remote(),
      walk: walk.snapshot,
      recorder: recorder.status,
      flash: this.flashText,
      power: { ...this.power },
      targetId: this.targetId,
      now: Date.now(),
    };
  }

  /** Called when settings that affect the glasses changed on the phone. */
  settingsChanged(): void {
    this.onRemoteChange();
  }

  private remote() {
    return withoutHidden(
      this.deps.connection.state ?? emptyState(),
      this.deps.settings.value.hidden,
    );
  }

  setTarget(sessionId: string): void {
    this.targetId = sessionId;
    this.draw();
  }

  reconnect(): void {
    this.deps.connection.wake();
    this.flash('Reconnecting...');
  }

  toggleWalk(): void {
    const { walk, connection } = this.deps;
    if (!walk.snapshot.active) {
      const steps = connection.state?.steps;
      void walk.start(steps && steps.date === localDate() ? steps.steps : null);
      return;
    }
    const stepsAtStart = walk.snapshot.stepsAtStart;
    const finished = walk.stop();
    if (!finished) return;
    const steps = connection.state?.steps;
    const walked =
      steps && stepsAtStart !== null && steps.date === localDate(finished.startedAt)
        ? Math.max(0, steps.steps - stepsAtStart)
        : undefined;
    void connection.send({ kind: 'walk.log', ...finished, steps: walked });
  }

  async journalDay(date: string): Promise<JournalDay | null> {
    try {
      const response = await this.deps.connection.http(`/journal/${date}`);
      return response.ok ? ((await response.json()) as JournalDay) : null;
    } catch {
      return null;
    }
  }

  // --- Events ---

  private onSdkEvent(event: EvenHubEvent): void {
    if (event.audioEvent) {
      this.deps.recorder.handleAudio(event.audioEvent);
      return;
    }
    const input = normalizeInput(event);
    if (!input || !this.filter.accept(input, Date.now())) return;
    this.taps.push(input);
  }

  private onInput(input: InputEvent | { kind: 'sleep' }): void {
    if (this.asleep && input.kind !== 'foreground' && input.kind !== 'background') {
      this.asleep = false;
      this.draw();
      return;
    }
    switch (input.kind) {
      case 'sleep':
        this.asleep = true;
        this.clearFlash();
        this.draw();
        return;
      case 'foreground':
        console.warn(`[app] foreground at ${new Date().toTimeString().slice(0, 8)}`);
        // The page may have been covered or dropped while the app was away.
        this.deps.renderer.invalidate();
        this.deps.connection.wake();
        this.deps.recorder.ensure();
        this.draw();
        return;
      case 'background':
        console.warn(`[app] background at ${new Date().toTimeString().slice(0, 8)}`);
        return;
      case 'longPress':
        void this.send({ kind: 'spotify', action: 'toggle' });
        return;
      default:
        this.stack[this.stack.length - 1]!.onInput(input, this);
    }
  }

  private onDeviceStatus(status: DeviceStatus): void {
    // Status updates carry a serial number; anything that is not the glasses is the ring.
    const isRing = this.glassesSn !== undefined && status.sn !== '' && status.sn !== this.glassesSn;
    if (!this.seenDevices.has(status.sn)) {
      this.seenDevices.add(status.sn);
      console.warn(
        `[device] ${isRing ? 'ring' : 'glasses'} ..${status.sn.slice(-4)} battery=${status.batteryLevel}`,
      );
    }
    if (status.batteryLevel !== undefined) {
      this.power[isRing ? 'ring' : 'glasses'] = {
        level: status.batteryLevel,
        charging: status.isCharging === true,
      };
      this.draw();
    }
    if (isRing || status.isWearing === undefined) return;
    this.wearing = status.isWearing;
    this.deps.recorder.setWearing(status.isWearing);
    this.offerBrief();
  }

  private onRemoteChange(): void {
    const state = this.deps.connection.state && this.remote();
    if (state) this.deps.recorder.setPaused(state.journal.paused);
    // The target is fixed once chosen, so a prompt never lands in whichever session happened to
    // report last. It changes only when the wearer switches it or the session goes away.
    if (state && !state.sessions.some((session) => session.id === this.targetId)) {
      this.targetId = resolveTarget(state, null)?.id ?? null;
    }
    this.offerBrief();
    this.draw();
  }

  /** Opens yesterday's summary once per day, the first time it is available on a worn device. */
  private offerBrief(): void {
    const brief = this.deps.connection.state?.journal.brief;
    if (this.briefOffered || !brief || this.wearing === false) return;
    if (this.stack.length !== 1) return;
    this.briefOffered = true;
    if (brief.date === this.deps.settings.value.briefSeen) return;
    void this.deps.settings.update({ briefSeen: brief.date });
    this.push(readerScreen(`Yesterday ${brief.date}`, brief.text));
  }

  private clearFlash(): void {
    clearTimeout(this.flashTimer);
    this.flashText = '';
  }

  private draw(): void {
    if (this.asleep) {
      this.deps.renderer.render(SLEEP_PAGE);
      return;
    }
    this.deps.renderer.render(this.stack[this.stack.length - 1]!.render(this.view()));
  }
}
