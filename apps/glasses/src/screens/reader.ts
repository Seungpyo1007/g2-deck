import { paginate } from '@g2-deck/protocol';
import type { Nav, Screen } from '../view.ts';
import { textPage } from './layout.ts';

const PAGE_CHARS = 300;

/**
 * Paged text. Tap or swipe past the bottom for the next page, swipe past the top for the previous
 * one, double tap to leave. `onDone` runs when the reader is left; by default it pops.
 */
export function readerScreen(title: string, text: string, onDone?: (nav: Nav) => void): Screen {
  const pages = paginate(text, PAGE_CHARS);
  let index = 0;
  const done = (nav: Nav) => (onDone ? onDone(nav) : nav.pop());
  return {
    render: () => textPage(`${title}  ${index + 1}/${pages.length}\n\n${pages[index] ?? ''}`),
    onInput(event, nav) {
      switch (event.kind) {
        case 'doubleTap':
          return done(nav);
        case 'tap':
        case 'bottom':
          if (index >= pages.length - 1) return done(nav);
          index += 1;
          return nav.flash('');
        case 'top':
          if (index > 0) {
            index -= 1;
            nav.flash('');
          }
          return;
      }
    },
  };
}
