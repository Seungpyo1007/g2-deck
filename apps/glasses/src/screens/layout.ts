import { ICON, SIDE_ICONS, battery, glasses, label, ring, type SideIcon } from '../sdk/icons.ts';
import { SCREEN, type ImageBox, type Page, type TextBox } from '../sdk/page.ts';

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
const CURSOR_WIDTH = 40;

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

export interface Battery {
  /** Percent, 0-100. */
  level: number;
  charging: boolean;
}

export interface Power {
  glasses: Battery | null;
  ring: Battery | null;
}

export interface SideRow {
  icon?: SideIcon;
  text: string;
}

export interface DeckContent {
  clock: string;
  /** Battery levels, drawn as icons in the top right corner. */
  power: Power;
  /** What the prompts go to, or what needs the wearer. */
  title: string;
  /** One line under the title: the latest event, a question, or the result of a command. */
  detail: string;
  menu: MenuText;
  /** Ambient values beside the menu, one per line, each with an optional icon. */
  side: SideRow[];
}

/** Header rows are tighter than body text so the menu keeps six rows. */
const HEAD_PAD = 2;
const HEAD_ROW = LINE + HEAD_PAD * 2 + 3;
const DECK = { clockWidth: 110, menuWidth: 300, powerWidth: 216, sideIconRows: 5 } as const;
const DECK_TOP = HEAD_ROW * 3;
/** Icon, battery and digits for one device. */
const POWER_SLOT = { width: 102, battery: 26, digits: 54 } as const;

/** Menu rows on the deck. */
export const DECK_ROWS = Math.floor((SCREEN.height - DECK_TOP - PAD * 2) / LINE);

function powerImage(power: Power): ImageBox {
  const devices = [
    { draw: glasses, battery: power.glasses },
    { draw: ring, battery: power.ring },
  ].filter((device): device is { draw: typeof glasses; battery: Battery } => !!device.battery);
  return {
    name: 'power',
    x: SCREEN.width - DECK.powerWidth,
    y: 5,
    width: DECK.powerWidth,
    height: ICON,
    key: devices.map((d) => `${Math.round(d.battery.level)}${d.battery.charging}`).join('|'),
    draw(ctx) {
      // Right-aligned, so a single device sits in the corner.
      let x = DECK.powerWidth - devices.length * POWER_SLOT.width - (devices.length - 1) * 12;
      for (const device of devices) {
        device.draw(ctx, x, 0);
        battery(ctx, x + POWER_SLOT.battery, 0, device.battery.level);
        const digits = `${Math.round(device.battery.level)}${device.battery.charging ? '+' : ''}`;
        label(ctx, digits, x + POWER_SLOT.digits, 0);
        x += POWER_SLOT.width + 12;
      }
    },
  };
}

function sideIconImage(rows: SideRow[], x: number, y: number): ImageBox {
  const icons = rows.slice(0, DECK.sideIconRows).map((row) => row.icon);
  return {
    name: 'sideicons',
    x,
    y,
    width: ICON,
    height: DECK.sideIconRows * LINE,
    key: icons.map((icon) => icon ?? '-').join(''),
    draw(ctx) {
      icons.forEach((icon, row) => icon && SIDE_ICONS[icon](ctx, 0, row * LINE + 2));
    },
  };
}

/**
 * Everything on one page, drawn without the firmware list so the whole width is usable and
 * nothing rebuilds: three header lines, the action menu, and ambient values beside it. Icons are
 * small pictures; dim and bright text are separate containers because brightness is set per
 * container.
 */
export function deckPage(content: DeckContent): Page {
  const head = { height: HEAD_ROW, pad: HEAD_PAD };
  const sideX = DECK.menuWidth + GAP;
  const sideTextX = sideX + ICON + 6;
  return {
    texts: [
      inputLayer(),
      { name: 'clock', x: 0, y: 0, width: DECK.clockWidth, content: content.clock, ...head },
      { name: 'title', x: 0, y: HEAD_ROW, width: SCREEN.width, content: content.title, ...head },
      {
        name: 'detail',
        x: 0,
        y: HEAD_ROW * 2,
        width: SCREEN.width,
        content: content.detail,
        dim: true,
        ...head,
      },
      ...menuBoxes(content.menu, 0, DECK_TOP, DECK.menuWidth),
      {
        name: 'side',
        x: sideTextX,
        y: DECK_TOP,
        width: SCREEN.width - sideTextX,
        height: SCREEN.height - DECK_TOP,
        content: content.side.map((row) => row.text).join('\n'),
        dim: true,
      },
    ],
    images: [powerImage(content.power), sideIconImage(content.side, sideX, DECK_TOP + PAD)],
    capture: 'input',
  };
}
