import {
  CreateStartUpPageContainer,
  ListContainerProperty,
  ListItemContainerProperty,
  RebuildPageContainer,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import { LIMITS, clipBytes, listItems, planRender, safeText, type Page } from './page.ts';

const RETRY_MS = 5000;
/** Text brightness levels (0-4). */
const BRIGHT = 4;
const DIM = 2;

/** Container ids are assigned by position: texts first, then the list. */
function containerId(page: Page, name: string): number {
  const index = page.texts.findIndex((text) => text.name === name);
  return index >= 0 ? index + 1 : page.texts.length + 1;
}

function containers(page: Page) {
  const textObject = page.texts.map(
    (text) =>
      new TextContainerProperty({
        xPosition: text.x,
        yPosition: text.y,
        width: text.width,
        height: text.height,
        borderWidth: text.border ? 1 : 0,
        borderColor: text.border ? 5 : 0,
        borderRadius: text.border ? 6 : 0,
        paddingLength: 6,
        containerID: containerId(page, text.name),
        containerName: text.name,
        isEventCapture: page.capture === text.name ? 1 : 0,
        content: clipBytes(safeText(text.content), LIMITS.rebuildTextBytes),
        textColor: text.dim ? DIM : BRIGHT,
      }),
  );
  const list = page.list;
  const listObject = list
    ? [
        new ListContainerProperty({
          xPosition: list.x,
          yPosition: list.y,
          width: list.width,
          height: list.height,
          borderWidth: 1,
          borderColor: 5,
          borderRadius: 6,
          paddingLength: 4,
          containerID: containerId(page, list.name),
          containerName: list.name,
          isEventCapture: page.capture === list.name ? 1 : 0,
          itemContainer: new ListItemContainerProperty({
            itemCount: listItems(list).length,
            itemWidth: 0,
            isItemSelectBorderEn: 1,
            itemName: listItems(list),
          }),
        }),
      ]
    : [];
  return { containerTotalNum: textObject.length + listObject.length, textObject, listObject };
}

/**
 * Draws pages on the glasses. Calls are serialised, and when pages arrive faster than the glasses
 * accept them only the newest one is drawn.
 */
export class Renderer {
  private current: Page | null = null;
  private wanted: Page | null = null;
  private started = false;
  private drawing = false;
  /** After a rejected page, drawing pauses briefly instead of retrying on every change. */
  private retryAt = 0;

  constructor(private readonly bridge: EvenAppBridge) {}

  render(page: Page): void {
    this.wanted = page;
    if (Date.now() >= this.retryAt) void this.drain();
  }

  /** Forces the next render to rebuild the page, e.g. after a system dialog covered it. */
  invalidate(): void {
    this.current = null;
    this.retryAt = 0;
    if (this.wanted) void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.drawing) return;
    this.drawing = true;
    try {
      while (this.wanted) {
        const page = this.wanted;
        this.wanted = null;
        try {
          await this.draw(page);
        } catch (error) {
          console.warn('[render]', error instanceof Error ? error.message : String(error));
          this.current = null;
          this.retryAt = Date.now() + RETRY_MS;
          // Keep the page so the next render() call after the pause can draw it.
          this.wanted ??= page;
          return;
        }
      }
    } finally {
      this.drawing = false;
    }
  }

  private async draw(page: Page): Promise<void> {
    for (const step of planRender(this.current, page)) {
      if (step.kind === 'rebuild') {
        await this.build(page);
      } else {
        const ok = await this.bridge.textContainerUpgrade(
          new TextContainerUpgrade({
            containerID: containerId(page, step.name),
            containerName: step.name,
            contentOffset: 0,
            contentLength: step.content.length,
            content: step.content.slice(0, LIMITS.upgradeTextChars),
          }),
        );
        if (!ok) console.warn('[render] text update rejected:', step.name);
      }
    }
    this.current = page;
  }

  private async build(page: Page): Promise<void> {
    if (!this.started) {
      // The startup call may only be made once, whether or not it succeeds.
      this.started = true;
      const result = await this.bridge.createStartUpPageContainer(
        new CreateStartUpPageContainer(containers(page)),
      );
      if (result === StartUpPageCreateResult.success) return;
      console.warn('[render] startup page rejected:', result);
    }
    const ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer(containers(page)));
    if (!ok) throw new Error('page rebuild rejected');
  }
}
