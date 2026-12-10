import type { InputEvent } from '../sdk/input.ts';

export interface MenuItem<A> {
  /** Stable identity, so the cursor follows an item when the menu changes around it. */
  key: string;
  label: string;
  action: A;
}

/**
 * A menu drawn by the app instead of the firmware list: the app owns the cursor, so moving it or
 * changing the items is an in-place text update, never a page rebuild.
 */
export class CursorMenu<A> {
  private items: MenuItem<A>[] = [];
  private index = 0;
  private key: string | null = null;
  /** First visible item. */
  private offset = 0;

  constructor(private readonly rows: number) {}

  /** Replaces the items. The cursor stays on the item it was on when that item still exists. */
  set(items: MenuItem<A>[]): void {
    this.items = items;
    const kept = items.findIndex((item) => item.key === this.key);
    this.select(kept >= 0 ? kept : Math.min(this.index, items.length - 1));
  }

  /** Puts the cursor on an item, if it is in the menu. */
  focus(key: string): void {
    const index = this.items.findIndex((item) => item.key === key);
    if (index >= 0) this.select(index);
  }

  /** Moves the cursor, wrapping at both ends. */
  move(delta: number): void {
    const count = this.items.length;
    if (count > 0) this.select((((this.index + delta) % count) + count) % count);
  }

  selected(): A | undefined {
    return this.items[this.index]?.action;
  }

  /**
   * Applies a gesture. Returns the selected action for a tap, `'moved'` when the cursor moved, and
   * null when the gesture is not for the menu.
   */
  input(event: InputEvent): { action: A } | 'moved' | null {
    if (event.kind === 'top' || event.kind === 'bottom') {
      this.move(event.kind === 'top' ? -1 : 1);
      return 'moved';
    }
    if (event.kind !== 'tap') return null;
    const action = this.selected();
    return action === undefined ? null : { action };
  }

  /**
   * The visible window as two columns of lines: cursor marks and labels. `^` and `v` mark rows
   * that have more items beyond them.
   */
  text(): { marks: string; labels: string } {
    const visible = this.items.slice(this.offset, this.offset + this.rows);
    const more = this.offset + this.rows < this.items.length;
    const marks = visible.map((_, row) => {
      if (this.offset + row === this.index) return '>';
      if (row === 0 && this.offset > 0) return '^';
      if (row === this.rows - 1 && more) return 'v';
      return '';
    });
    return { marks: marks.join('\n'), labels: visible.map((item) => item.label).join('\n') };
  }

  private select(index: number): void {
    this.index = Math.max(0, index);
    this.key = this.items[this.index]?.key ?? null;
    if (this.index < this.offset) this.offset = this.index;
    if (this.index >= this.offset + this.rows) this.offset = this.index - this.rows + 1;
    this.offset = Math.max(0, Math.min(this.offset, this.items.length - this.rows));
  }
}
