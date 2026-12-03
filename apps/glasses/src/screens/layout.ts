import { SCREEN, type ListBox, type Page, type TextBox } from '../sdk/page.ts';

const GAP = 4;

/** One text container filling the display. */
export function textPage(content: string): Page {
  return {
    texts: [{ name: 'main', x: 0, y: 0, width: SCREEN.width, height: SCREEN.height, content }],
    capture: 'main',
  };
}

/** A text area above a list that captures input. */
export function headedList(content: string, items: string[], headerHeight: number): Page {
  const text: TextBox = {
    name: 'head',
    x: 0,
    y: 0,
    width: SCREEN.width,
    height: headerHeight,
    content,
  };
  const list: ListBox = {
    name: 'list',
    x: 0,
    y: headerHeight + GAP,
    width: SCREEN.width,
    height: SCREEN.height - headerHeight - GAP,
    items,
  };
  return { texts: [text], list, capture: 'list' };
}

/** A list on the left that captures input, with a text panel on the right. */
export function sideMenu(items: string[], content: string, menuWidth: number): Page {
  const list: ListBox = {
    name: 'menu',
    x: 0,
    y: 0,
    width: menuWidth,
    height: SCREEN.height,
    items,
  };
  const text: TextBox = {
    name: 'info',
    x: menuWidth + GAP,
    y: 0,
    width: SCREEN.width - menuWidth - GAP,
    height: SCREEN.height,
    content,
  };
  return { texts: [text], list, capture: 'menu' };
}

export function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function lines(...parts: (string | false | null | undefined)[]): string {
  return parts.filter((part): part is string => typeof part === 'string').join('\n');
}

export interface DeckContent {
  clock: string;
  status: string;
  /** Label and value lines, drawn side by side; both must have the same number of lines. */
  labels: string;
  values: string;
  /** A highlighted box above the rows, for something that needs the wearer. */
  alert?: string;
  items: string[];
}

const DECK = { listX: 396, labelWidth: 96, top: 44, alertHeight: 110 } as const;

/**
 * Everything on one page: a status line, labelled rows of live values, and one action list on the
 * right that captures input. Dim and bright text are separate containers because brightness is
 * set per container.
 */
export function deckPage(content: DeckContent): Page {
  const rowsTop = content.alert ? DECK.top + DECK.alertHeight + GAP : DECK.top;
  const valueX = DECK.labelWidth + GAP;
  const valueWidth = DECK.listX - GAP - valueX;
  const texts: TextBox[] = [
    { name: 'clock', x: 0, y: 0, width: DECK.labelWidth, height: 42, content: content.clock },
    {
      name: 'status',
      x: valueX,
      y: 0,
      width: valueWidth,
      height: 42,
      content: content.status,
      dim: true,
    },
  ];
  if (content.alert) {
    texts.push({
      name: 'alert',
      x: 0,
      y: DECK.top,
      width: DECK.listX - GAP,
      height: DECK.alertHeight,
      content: content.alert,
      border: true,
    });
  }
  texts.push(
    {
      name: 'labels',
      x: 0,
      y: rowsTop,
      width: DECK.labelWidth,
      height: SCREEN.height - rowsTop,
      content: content.labels,
      dim: true,
    },
    {
      name: 'values',
      x: valueX,
      y: rowsTop,
      width: valueWidth,
      height: SCREEN.height - rowsTop,
      content: content.values,
      // Everything else steps back while the alert is up.
      dim: Boolean(content.alert),
    },
  );
  const list: ListBox = {
    name: 'actions',
    x: DECK.listX,
    y: 0,
    width: SCREEN.width - DECK.listX,
    height: SCREEN.height,
    items: content.items,
  };
  return { texts, list, capture: 'actions' };
}
