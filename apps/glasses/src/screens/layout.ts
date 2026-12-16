import { SCREEN, type Page, type TextBox } from '../sdk/page.ts';

const GAP = 4;

/** One text container filling the display. */
export function textPage(content: string): Page {
  return {
    texts: [{ name: 'main', x: 0, y: 0, width: SCREEN.width, height: SCREEN.height, content }],
    capture: 'main',
  };
}

/** Height of one text line in the firmware font. */
const LINE = 27;
const PAD = 6;
const CURSOR_WIDTH = 30;

/** Height of a text container that shows `count` lines without scrolling. */
function linesHeight(count: number): number {
  return count * LINE + PAD * 2 + 3;
}

/**
 * Swipes and taps go to an empty container behind everything else. Because it never has anything
 * to scroll, every swipe reaches its boundary and is reported to the app.
 */
function inputLayer(): TextBox {
  return { name: 'input', x: 0, y: 0, width: SCREEN.width, height: SCREEN.height, content: ' ' };
}

function menuBoxes(
  menu: MenuText,
  x: number,
  y: number,
  width: number,
): [cursor: TextBox, labels: TextBox] {
  const height = SCREEN.height - y;
  return [
    { name: 'cursor', x, y, width: CURSOR_WIDTH, height, content: menu.marks },
    {
      name: 'menu',
      x: x + CURSOR_WIDTH,
      y,
      width: width - CURSOR_WIDTH,
      height,
      content: menu.labels,
    },
  ];
}

export interface MenuText {
  marks: string;
  labels: string;
}

/** Menu rows that fit under a header of `headLines` lines. */
export function menuRows(headLines: number): number {
  return Math.floor((SCREEN.height - linesHeight(headLines) - GAP - PAD * 2) / LINE);
}

/** A header above a full-width cursor menu. */
export function menuPage(head: string, headLines: number, menu: MenuText): Page {
  const top = linesHeight(headLines);
  return {
    texts: [
      inputLayer(),
      { name: 'head', x: 0, y: 0, width: SCREEN.width, height: top, content: head },
      ...menuBoxes(menu, 0, top + GAP, SCREEN.width),
    ],
    capture: 'input',
  };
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
  /** What the prompts go to, or what needs the wearer. */
  title: string;
  /** One line under the title: the latest event, a question, or the result of a command. */
  detail: string;
  menu: MenuText;
  /** Ambient values beside the menu, one per line. */
  side: string;
}

const DECK = { clockWidth: 150, menuWidth: 330 } as const;
const DECK_TOP = linesHeight(1) * 2;

/** Menu rows on the deck. */
export const DECK_ROWS = Math.floor((SCREEN.height - DECK_TOP - PAD * 2) / LINE);

/**
 * Everything on one page, drawn without the firmware list so the whole width is usable and
 * nothing rebuilds: two header lines, the action menu, and ambient values beside it. Dim and
 * bright text are separate containers because brightness is set per container.
 */
export function deckPage(content: DeckContent): Page {
  const row = linesHeight(1);
  const sideX = DECK.menuWidth + GAP;
  return {
    texts: [
      inputLayer(),
      { name: 'clock', x: 0, y: 0, width: DECK.clockWidth, height: row, content: content.clock },
      {
        name: 'title',
        x: DECK.clockWidth,
        y: 0,
        width: SCREEN.width - DECK.clockWidth,
        height: row,
        content: content.title,
      },
      {
        name: 'detail',
        x: 0,
        y: row,
        width: SCREEN.width,
        height: row,
        content: content.detail,
        dim: true,
      },
      ...menuBoxes(content.menu, 0, DECK_TOP, DECK.menuWidth),
      {
        name: 'side',
        x: sideX,
        y: DECK_TOP,
        width: SCREEN.width - sideX,
        height: SCREEN.height - DECK_TOP,
        content: content.side,
        dim: true,
      },
    ],
    capture: 'input',
  };
}
