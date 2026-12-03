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
