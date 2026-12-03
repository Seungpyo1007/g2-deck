import { AudioInputSource, type AudioEvent, type EvenAppBridge } from '@evenrealities/even_hub_sdk';
import { encodeAudioChunk, type AudioSource } from '@g2-deck/protocol';
import { Framer } from './framer.ts';
import type { Uploader } from './uploader.ts';

/**
 * off: disabled in settings. paused: paused from the glasses or phone. waiting: should be
 * recording but no audio is arriving. glasses / phone: recording from that microphone.
 */
export type RecorderStatus = 'off' | 'paused' | 'waiting' | 'glasses' | 'phone';

const WATCHDOG_MS = 10_000;

/** Captures the microphone for the journal and hands speech to the uploader. */
export class Recorder {
  status: RecorderStatus = 'off';
  onChange: () => void = () => undefined;

  private enabled = false;
  private paused = false;
  private wearing = true;
  /** The microphone currently opened, or null when capture is stopped. */
  private open: AudioSource | null = null;
  private lastAudioAt = 0;
  private readonly framer = new Framer();
  private timer: ReturnType<typeof setInterval> | undefined;
  private busy: Promise<void> = Promise.resolve();

  constructor(
    private readonly bridge: EvenAppBridge,
    private readonly uploader: Uploader,
  ) {}

  start(): void {
    this.timer ??= setInterval(() => this.ensure(), WATCHDOG_MS);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.ensure();
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.ensure();
  }

  /** The glasses microphone is used only while the glasses are worn. */
  setWearing(wearing: boolean): void {
    if (this.wearing === wearing) return;
    this.wearing = wearing;
    this.ensure();
  }

  /** Feeds a microphone event from the SDK. */
  handleAudio(event: AudioEvent): void {
    if (this.open === null) return;
    const now = Date.now();
    this.lastAudioAt = now;
    const source: AudioSource = event.source === AudioInputSource.Phone ? 'phone' : 'glasses';
    for (const chunk of this.framer.push(event.audioPcm, source, now)) {
      void this.uploader.push(encodeAudioChunk(chunk));
    }
    this.setStatus(source);
  }

  /**
   * Brings capture in line with the settings. Also called periodically and when the app returns
   * to the foreground, because the system can stop capture without telling the app.
   */
  ensure(): void {
    this.busy = this.busy
      .then(() => this.reconcile())
      .catch((error) => console.warn('[recorder]', error));
  }

  private async reconcile(): Promise<void> {
    const wanted: AudioSource | null =
      !this.enabled || this.paused ? null : this.wearing ? 'glasses' : 'phone';

    if (wanted === null) {
      if (this.open !== null) await this.close();
      this.setStatus(this.enabled ? 'paused' : 'off');
      return;
    }

    const stalled = Date.now() - this.lastAudioAt > WATCHDOG_MS;
    if (this.open === wanted && !stalled) return;
    if (this.open !== null && this.open !== wanted) await this.close();

    const ok = await this.bridge.audioControl(
      true,
      wanted === 'glasses' ? AudioInputSource.Glasses : AudioInputSource.Phone,
    );
    this.open = ok ? wanted : null;
    if (!ok || stalled) this.setStatus('waiting');
  }

  private async close(): Promise<void> {
    this.open = null;
    for (const chunk of this.framer.flush()) void this.uploader.push(encodeAudioChunk(chunk));
    await this.bridge.audioControl(false).catch(() => false);
  }

  private setStatus(status: RecorderStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.onChange();
  }
}
