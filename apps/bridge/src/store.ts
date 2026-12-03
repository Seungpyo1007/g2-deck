import { emptyState, type State } from '@g2-deck/protocol';

type Listener = (state: State) => void;

/** Holds the state snapshot and notifies listeners once per tick after changes. */
export class Store {
  readonly state: State = emptyState();
  private readonly listeners = new Set<Listener>();
  private scheduled = false;

  update(mutate: (state: State) => void): void {
    mutate(this.state);
    if (this.scheduled) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      for (const listener of this.listeners) listener(this.state);
    });
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
