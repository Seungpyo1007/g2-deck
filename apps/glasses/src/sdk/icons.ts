/**
 * Pixel icons for the glasses, drawn on a canvas and thresholded to on/off pixels by the renderer.
 * Each icon fits a 24 x 24 box whose top-left corner is (x, y). Strokes are at least 2 px.
 */
export type Draw = CanvasRenderingContext2D;

export const ICON = 24;

function ellipse(ctx: Draw, cx: number, cy: number, rx: number, ry: number): void {
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** A battery outline filled in proportion to `level` (0-100). */
export function battery(ctx: Draw, x: number, y: number, level: number): void {
  ctx.fillRect(x, y + 6, 20, 12);
  ctx.clearRect(x + 2, y + 8, 16, 8);
  ctx.fillRect(x + 20, y + 9, 2, 6);
  const width = Math.round((Math.max(0, Math.min(100, level)) / 100) * 14);
  if (width > 0) ctx.fillRect(x + 3, y + 9, width, 6);
}

export function glasses(ctx: Draw, x: number, y: number): void {
  for (const lens of [x + 1, x + 14]) {
    ctx.fillRect(lens, y + 8, 9, 9);
    ctx.clearRect(lens + 2, y + 10, 5, 5);
  }
  ctx.fillRect(x + 10, y + 10, 4, 2);
}

export function ring(ctx: Draw, x: number, y: number): void {
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x + 12, y + 14, 7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillRect(x + 9, y + 2, 6, 4);
}

export function note(ctx: Draw, x: number, y: number): void {
  ellipse(ctx, x + 9, y + 18, 5, 4);
  ctx.fillRect(x + 12, y + 3, 2, 15);
  ctx.fillRect(x + 12, y + 3, 8, 3);
  ctx.fillRect(x + 18, y + 3, 2, 7);
}

export function steps(ctx: Draw, x: number, y: number): void {
  ellipse(ctx, x + 7, y + 7, 4, 5);
  ellipse(ctx, x + 7, y + 16, 3, 2.5);
  ellipse(ctx, x + 17, y + 11, 4, 5);
  ellipse(ctx, x + 17, y + 20, 3, 2.5);
}

export function mic(ctx: Draw, x: number, y: number): void {
  ctx.beginPath();
  ctx.roundRect(x + 9, y + 1, 6, 12, 3);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x + 12, y + 10, 7, 0, Math.PI);
  ctx.stroke();
  ctx.fillRect(x + 11, y + 17, 2, 4);
  ctx.fillRect(x + 7, y + 21, 10, 2);
}

export const SIDE_ICONS = { note, steps, mic } as const;
export type SideIcon = keyof typeof SIDE_ICONS;

/** Bold digits beside an icon, vertically centred on the icon box. */
export function label(ctx: Draw, text: string, x: number, y: number): number {
  ctx.font = 'bold 19px -apple-system, "Helvetica Neue", Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + ICON / 2 + 1);
  return ctx.measureText(text).width;
}
