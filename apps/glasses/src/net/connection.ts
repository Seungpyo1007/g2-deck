import {
  ServerMessageSchema,
  type Command,
  type CommandResult,
  type State,
} from '@g2-deck/protocol';

export type LinkStatus = 'unconfigured' | 'connecting' | 'online' | 'offline';

const COMMAND_TIMEOUT_MS = 8000;
/** The bridge sends a snapshot at least every 20 seconds. */
const SILENCE_LIMIT_MS = 45_000;
const MAX_BACKOFF_MS = 15_000;
/** A phone that changes networks can leave an attempt hanging. */
const CONNECT_TIMEOUT_MS = 10_000;
const MAX_BUFFERED_BYTES = 1_000_000;

interface Waiter {
  resolve: (result: CommandResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** WebSocket link to the bridge with automatic reconnection. */
export class Connection {
  status: LinkStatus = 'unconfigured';
  state: State | null = null;
  onChange: () => void = () => undefined;
  /** Called every time the link comes up. */
  onOnline: () => void = () => undefined;

  private url = '';
  private token = '';
  private socket: WebSocket | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private connectTimer: ReturnType<typeof setTimeout> | undefined;
  private watchdog: ReturnType<typeof setInterval> | undefined;
  private attempts = 0;
  private listening = false;
  private lastMessageAt = 0;
  private nextId = 1;
  private readonly waiters = new Map<string, Waiter>();

  get configured(): boolean {
    return this.url !== '' && this.token !== '';
  }

  /** Sets the bridge address and (re)connects. */
  configure(url: string, token: string): void {
    this.url = url;
    this.token = token;
    this.attempts = 0;
    this.close();
    if (!this.configured) {
      this.setStatus('unconfigured');
      return;
    }
    this.watchdog ??= setInterval(() => this.checkAlive(), 10_000);
    if (!this.listening && typeof window !== 'undefined') {
      this.listening = true;
      window.addEventListener('online', () => this.wake());
    }
    this.open();
  }

  /** Reconnects now if the link is down, e.g. when the app returns to the foreground. */
  wake(): void {
    if (!this.configured) return;
    if (this.socket?.readyState === WebSocket.OPEN && !this.silent()) return;
    this.attempts = 0;
    this.close();
    this.open();
  }

  send(command: Command): Promise<CommandResult> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ ok: false, message: 'Bridge offline' });
    }
    const id = String(this.nextId++);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        resolve({ ok: false, message: 'No reply from bridge' });
      }, COMMAND_TIMEOUT_MS);
      this.waiters.set(id, { resolve, timer });
      socket.send(JSON.stringify({ type: 'command', id, command }));
    });
  }

  /** Sends one binary frame. Returns false when it could not be sent right now. */
  sendBinary(frame: Uint8Array): boolean {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) return false;
    socket.send(frame as Uint8Array<ArrayBuffer>);
    return true;
  }

  /** Authenticated HTTP request to the bridge. */
  async http(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.token}`);
    if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
    return fetch(this.url + path, { ...init, headers });
  }

  private open(): void {
    this.setStatus(this.state ? 'offline' : 'connecting');
    let socket: WebSocket;
    try {
      const wsUrl = this.url.replace(/^http/, 'ws') + `/ws?token=${encodeURIComponent(this.token)}`;
      socket = new WebSocket(wsUrl);
    } catch {
      this.scheduleRetry();
      return;
    }
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    this.connectTimer = setTimeout(() => {
      if (this.socket !== socket || socket.readyState !== WebSocket.CONNECTING) return;
      console.warn('[link] connect timed out');
      this.close();
      this.setStatus(this.state ? 'offline' : 'connecting');
      this.scheduleRetry();
    }, CONNECT_TIMEOUT_MS);

    socket.onopen = () => {
      if (this.socket !== socket) return;
      clearTimeout(this.connectTimer);
      this.attempts = 0;
      this.lastMessageAt = Date.now();
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket || typeof event.data !== 'string') return;
      this.lastMessageAt = Date.now();
      let json: unknown;
      try {
        json = JSON.parse(event.data);
      } catch {
        return;
      }
      const parsed = ServerMessageSchema.safeParse(json);
      if (!parsed.success) return;
      const message = parsed.data;
      if (message.type === 'state') {
        this.state = message.state;
        const wasOnline = this.status === 'online';
        this.status = 'online';
        this.onChange();
        if (!wasOnline) this.onOnline();
      } else {
        const waiter = this.waiters.get(message.id);
        if (!waiter) return;
        clearTimeout(waiter.timer);
        this.waiters.delete(message.id);
        waiter.resolve({ ok: message.ok, message: message.message });
      }
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      clearTimeout(this.connectTimer);
      console.warn(`[link] closed code=${event.code}`);
      this.socket = undefined;
      this.failWaiters();
      this.setStatus(this.state ? 'offline' : 'connecting');
      this.scheduleRetry();
    };
    socket.onerror = () => socket.close();
  }

  private close(): void {
    clearTimeout(this.retry);
    clearTimeout(this.connectTimer);
    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      socket.onerror = null;
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    }
    this.failWaiters();
  }

  private scheduleRetry(): void {
    clearTimeout(this.retry);
    const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(this.attempts, 4));
    this.attempts += 1;
    this.retry = setTimeout(() => this.open(), delay);
  }

  private silent(): boolean {
    return Date.now() - this.lastMessageAt > SILENCE_LIMIT_MS;
  }

  /** A suspended WebView can leave a socket that looks open but is dead. */
  private checkAlive(): void {
    if (this.socket?.readyState === WebSocket.OPEN && this.silent()) this.wake();
  }

  private failWaiters(): void {
    for (const waiter of this.waiters.values()) {
      clearTimeout(waiter.timer);
      waiter.resolve({ ok: false, message: 'Bridge offline' });
    }
    this.waiters.clear();
  }

  private setStatus(status: LinkStatus): void {
    if (this.status === status) return;
    console.warn(`[link] ${status} at ${new Date().toTimeString().slice(0, 8)}`);
    this.status = status;
    this.onChange();
  }
}
