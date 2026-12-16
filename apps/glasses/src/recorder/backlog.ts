/** Stores audio frames on the phone while the bridge is unreachable. */
export interface Backlog {
  /** Number of stored frames. */
  size(): Promise<number>;
  add(frame: Uint8Array): Promise<void>;
  /** The oldest frame and a handle to delete it, or null when empty. */
  peek(): Promise<{ key: number; frame: Uint8Array } | null>;
  remove(key: number): Promise<void>;
}

const DB_NAME = 'g2deck';
const STORE = 'audio';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** IndexedDB backlog bounded by total bytes; the oldest audio is dropped when it is full. */
export class IndexedDbBacklog implements Backlog {
  private db: Promise<IDBDatabase> | undefined;
  private bytes: number | undefined;

  constructor(private readonly maxBytes = 200 * 1024 * 1024) {}

  async size(): Promise<number> {
    return request((await this.store('readonly')).count());
  }

  async add(frame: Uint8Array): Promise<void> {
    this.bytes ??= await this.measure();
    while (this.bytes + frame.byteLength > this.maxBytes) {
      const oldest = await this.peek();
      if (!oldest) break;
      await this.remove(oldest.key);
    }
    await request((await this.store('readwrite')).add(frame));
    this.bytes += frame.byteLength;
  }

  async peek(): Promise<{ key: number; frame: Uint8Array } | null> {
    const cursor = await request((await this.store('readonly')).openCursor());
    if (!cursor) return null;
    return { key: cursor.key as number, frame: cursor.value as Uint8Array };
  }

  async remove(key: number): Promise<void> {
    const store = await this.store('readwrite');
    const frame = (await request(store.get(key))) as Uint8Array | undefined;
    await request(store.delete(key));
    if (frame && this.bytes !== undefined) this.bytes = Math.max(0, this.bytes - frame.byteLength);
  }

  private async measure(): Promise<number> {
    const frames = (await request((await this.store('readonly')).getAll())) as Uint8Array[];
    return frames.reduce((sum, frame) => sum + frame.byteLength, 0);
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    this.db ??= new Promise((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE, { autoIncrement: true });
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    return (await this.db).transaction(STORE, mode).objectStore(STORE);
  }
}

/** In-memory backlog for environments without IndexedDB and for tests. */
export class MemoryBacklog implements Backlog {
  private readonly frames = new Map<number, Uint8Array>();
  private nextKey = 1;

  async size(): Promise<number> {
    return this.frames.size;
  }

  async add(frame: Uint8Array): Promise<void> {
    this.frames.set(this.nextKey++, frame);
  }

  async peek(): Promise<{ key: number; frame: Uint8Array } | null> {
    for (const [key, frame] of this.frames) return { key, frame };
    return null;
  }

  async remove(key: number): Promise<void> {
    this.frames.delete(key);
  }
}

/**
 * Uses `primary` until it fails, then `fallback` for the rest of the run. Phone WebViews can
 * refuse IndexedDB (private storage, a half-created database), and recording should carry on.
 */
export class FallbackBacklog implements Backlog {
  private active: Backlog;

  constructor(
    primary: Backlog,
    private readonly fallback: Backlog,
  ) {
    this.active = primary;
  }

  size = (): Promise<number> => this.run((backlog) => backlog.size());
  add = (frame: Uint8Array): Promise<void> => this.run((backlog) => backlog.add(frame));
  peek = (): Promise<{ key: number; frame: Uint8Array } | null> =>
    this.run((backlog) => backlog.peek());
  remove = (key: number): Promise<void> => this.run((backlog) => backlog.remove(key));

  private async run<T>(call: (backlog: Backlog) => Promise<T>): Promise<T> {
    if (this.active === this.fallback) return call(this.fallback);
    try {
      return await call(this.active);
    } catch (error) {
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      console.warn(`[recorder] phone storage unavailable, buffering in memory (${reason})`);
      this.active = this.fallback;
      return call(this.fallback);
    }
  }
}
