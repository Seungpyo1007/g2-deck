/** Display size of one eye. */
export const SCREEN = { width: 576, height: 288 } as const;

export const LIMITS = {
  /** Bytes of text accepted when a page is created or rebuilt. */
  rebuildTextBytes: 900,
  /** Characters accepted by an in-place text update. */
  upgradeTextChars: 2000,
  listItems: 20,
  /** Bytes per list item. */
  listItemBytes: 60,
} as const;

interface Box {
  /** Unique per page, at most 16 characters. */
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextBox extends Box {
  content: string;
  border?: boolean;
  /** Drawn at reduced brightness. Brightness applies to the whole container. */
  dim?: boolean;
  /** Inner padding in pixels; 6 when omitted. */
  pad?: number;
}

/** A small picture drawn by the app, e.g. a row of icons. At most 288 x 144 and four per page. */
export interface ImageBox extends Box {
  /** Identifies what is drawn; the picture is sent again only when this changes. */
  key: string;
  draw(ctx: CanvasRenderingContext2D): void;
}

export interface ListBox extends Box {
  items: string[];
}

/** A full glasses page. Exactly one container, named by `capture`, receives input. */
export interface Page {
  texts: TextBox[];
  list?: ListBox;
  images?: ImageBox[];
  capture: string;
}

const encoder = new TextEncoder();

/** Cuts text to a UTF-8 byte budget without splitting a character. */
export function clipBytes(text: string, maxBytes: number): string {
  if (encoder.encode(text).byteLength <= maxBytes) return text;
  let out = '';
  let used = 0;
  for (const char of text) {
    const size = encoder.encode(char).byteLength;
    if (used + size > maxBytes) break;
    out += char;
    used += size;
  }
  return out;
}

/** Text containers cannot be empty. */
export function safeText(content: string): string {
  return content === '' ? ' ' : content;
}

export function listItems(list: ListBox): string[] {
  const items = list.items
    .slice(0, LIMITS.listItems)
    .map((item) => clipBytes(item, LIMITS.listItemBytes));
  return items.length > 0 ? items : [' '];
}

/**
 * Everything about a page except text content. Two pages with the same key can be switched with
 * in-place text updates; a different key needs a rebuild.
 */
export function structureKey(page: Page): string {
  return JSON.stringify({
    capture: page.capture,
    texts: page.texts.map(({ content: _content, ...box }) => box),
    list: page.list ? { ...page.list, items: listItems(page.list) } : null,
    images: (page.images ?? []).map(({ key: _key, draw: _draw, ...box }) => box),
  });
}

export type RenderStep =
  | { kind: 'rebuild' }
  | { kind: 'text'; name: string; content: string }
  | { kind: 'image'; name: string };

/** The SDK calls needed to get from the page on the glasses to the wanted page. */
export function planRender(current: Page | null, next: Page): RenderStep[] {
  const steps: RenderStep[] = [];
  const rebuild = current === null || structureKey(current) !== structureKey(next);
  if (rebuild) steps.push({ kind: 'rebuild' });

  for (const text of next.texts) {
    const content = safeText(text.content);
    if (rebuild) {
      // A rebuild carries less text than an update, so long text is completed afterwards.
      if (clipBytes(content, LIMITS.rebuildTextBytes) !== content) {
        steps.push({ kind: 'text', name: text.name, content });
      }
      continue;
    }
    const before = current?.texts.find((item) => item.name === text.name);
    if (!before || safeText(before.content) !== content) {
      steps.push({ kind: 'text', name: text.name, content });
    }
  }
  // A rebuilt page starts with empty pictures, so all of them are sent again.
  for (const image of next.images ?? []) {
    const before = current?.images?.find((item) => item.name === image.name);
    if (rebuild || before?.key !== image.key) steps.push({ kind: 'image', name: image.name });
  }
  return steps;
}
