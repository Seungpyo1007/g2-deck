import type { Backlog } from './backlog.ts';

/**
 * Delivers audio frames in capture order. Frames go straight out while the link is up and nothing
 * is waiting; otherwise they are stored and sent, oldest first, once the link returns.
 */
export class Uploader {
  private pending = 0;
  private draining: Promise<void> | undefined;
  private again = false;
  private ready: Promise<void>;

  constructor(
    private readonly backlog: Backlog,
    /** Sends one frame; false means it could not be sent right now. */
    private readonly send: (frame: Uint8Array) => boolean,
    private readonly wait: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    this.ready = backlog
      .size()
      .then((size) => void (this.pending = size))
      .catch(() => undefined);
  }

  get backlogSize(): number {
    return this.pending;
  }

  async push(frame: Uint8Array): Promise<void> {
    await this.ready;
    if (this.pending === 0 && this.send(frame)) return;
    this.pending += 1;
    try {
      await this.backlog.add(frame);
    } catch (error) {
      this.pending -= 1;
      console.warn('[recorder] could not store audio:', error);
    }
    void this.drain();
  }

  /** Sends stored frames until the backlog is empty or the link stops accepting them. */
  drain(): Promise<void> {
    if (this.draining) {
      // A frame may have been stored after the running pass looked; make it look again.
      this.again = true;
      return this.draining;
    }
    this.draining = (async () => {
      await this.ready;
      do {
        this.again = false;
        await this.pass();
      } while (this.again);
    })().finally(() => (this.draining = undefined));
    return this.draining;
  }

  private async pass(): Promise<void> {
    try {
      for (;;) {
        const next = await this.backlog.peek();
        if (!next) return;
        if (!this.send(next.frame)) return;
        await this.backlog.remove(next.key);
        this.pending = Math.max(0, this.pending - 1);
        // Yield so a large backlog does not flood the socket.
        await this.wait(5);
      }
    } catch (error) {
      console.warn('[recorder] backlog error:', error);
    }
  }
}
