// The state behind HexCursor: which honeycomb cells are lit, how brightly, and
// how they fade. No DOM and no clock of its own, so it can be tested as is.
//
// All positions are in the backdrop layer's own coordinates, in CSS pixels
// from its top-left, on the `.molten-hex` grid: pointy-top cells, side 9,
// width 16, rows 13.5 apart, odd rows shifted half a cell left.

export const HEX_W = 16;
export const HEX_ROW = 13.5;
export const HEX_SIDE = 9;

/** The whole design is in these numbers. */
export const TUNING = {
  /** How far from the pointer cells light up, and how long they take to fade. */
  radius: 58,
  fadeMs: 520,
  /** The ripple: its reach, how long the front takes to get there, the fade
   *  behind the front (shorter, so it reads as a ring), and its brightness
   *  next to the pointer's. */
  rippleRadius: 270,
  rippleMs: 720,
  rippleFadeMs: 210,
  rippleLevel: 0.75,
  /** Cells touching text stay dark, easing back to full over this distance. */
  textEase: 26,
};

/** A jump longer than this in one frame is a teleport (the End key, a pointer
 *  coming back in elsewhere), not a movement to draw a trail along. */
const MAX_STEP = 900;

/** Below this a cell cannot be seen, and is not worth drawing. */
const UNSEEN = 0.04;

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Cell {
  x: number;
  y: number;
  /** Brightness when lit (0..1), when that was, and how long it lasts. */
  peak: number;
  at: number;
  fade: number;
}

export function cellCentre(col: number, row: number) {
  return { x: HEX_W / 2 + HEX_W * col - (row % 2 ? HEX_W / 2 : 0), y: HEX_SIDE + HEX_ROW * row };
}

/** Calls `visit` for every cell whose centre is within `radius` of the segment
 *  a-b (a point when they are equal), with its distance from it. */
export function cellsNear(
  ax: number, ay: number, bx: number, by: number, radius: number,
  visit: (col: number, row: number, x: number, y: number, distance: number) => void,
) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const left = Math.min(ax, bx) - radius;
  const right = Math.max(ax, bx) + radius;
  const firstRow = Math.max(0, Math.ceil((Math.min(ay, by) - radius - HEX_SIDE) / HEX_ROW));
  const lastRow = Math.floor((Math.max(ay, by) + radius - HEX_SIDE) / HEX_ROW);
  for (let row = firstRow; row <= lastRow; row++) {
    const { x: x0, y } = cellCentre(0, row);
    const lastCol = Math.floor((right - x0) / HEX_W);
    for (let col = Math.max(0, Math.ceil((left - x0) / HEX_W)); col <= lastCol; col++) {
      const x = x0 + HEX_W * col;
      const t = len2 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
      const distance = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (distance <= radius) visit(col, row, x, y, distance);
    }
  }
}

/** How brightly a cell may light given the text on the page: 0 when it touches
 *  a line of text, 1 well clear of it. Secondary text on the backdrop's bands
 *  sits just above AA, so there is no room for any light behind it. */
export function clearOfText(x: number, y: number, text: Rect[]): number {
  let nearest = Infinity;
  for (const r of text) {
    // The gap between the cell's own box and the text's.
    const gx = Math.max(r.left - x, x - r.right, 0);
    const gy = Math.max(r.top - y, y - r.bottom, 0);
    nearest = Math.min(nearest, Math.hypot(Math.max(0, gx - HEX_W / 2), Math.max(0, gy - HEX_SIDE)));
    if (nearest === 0) return 0;
  }
  return Math.min(1, nearest / TUNING.textEase);
}

export class HexField {
  private cells = new Map<number, Cell>();
  private clear = new Map<number, number>();
  private text: Rect[] = [];
  private last: { x: number; y: number } | null = null;
  private ripple: { x: number; y: number; start: number; front: number } | null = null;

  /** Anything still lit or spreading? When not, the loop can stop. */
  get active() {
    return this.cells.size > 0 || this.ripple !== null;
  }

  setText(text: Rect[]) {
    this.text = text;
    this.clear.clear();
  }

  /** The pointer is at (x, y): light the cells along its path since last time. */
  moveTo(x: number, y: number, now: number) {
    const from = this.last;
    this.last = { x, y };
    if (from && from.x === x && from.y === y) return;
    const jumped = !from || Math.hypot(x - from.x, y - from.y) > MAX_STEP;
    const { radius, fadeMs } = TUNING;
    cellsNear(jumped ? x : from.x, jumped ? y : from.y, x, y, radius, (col, row, cx, cy, d) => {
      const k = 1 - d / radius;
      this.light(col, row, cx, cy, k * k * (3 - 2 * k), fadeMs, now);
    });
  }

  /** The pointer has left; the next move starts a new trail. */
  lift() {
    this.last = null;
  }

  /** One ripple from (x, y), taking over from any still spreading. */
  hit(x: number, y: number, now: number) {
    this.ripple = { x, y, start: now, front: 0 };
  }

  reset() {
    this.cells.clear();
    this.ripple = null;
    this.last = null;
  }

  /** Moves the ripple on, then reports each lit cell's brightness (0..1) and
   *  drops the ones that have gone out. */
  step(now: number, visit: (x: number, y: number, level: number) => void) {
    this.spread(now);
    for (const [key, c] of this.cells) {
      const left = 1 - (now - c.at) / c.fade;
      const level = c.peak * left ** 1.5;
      if (!(left > 0) || level < UNSEEN) this.cells.delete(key);
      else visit(c.x, c.y, Math.min(level, c.peak));
    }
  }

  private spread(now: number) {
    const r = this.ripple;
    if (!r) return;
    const { rippleRadius, rippleMs, rippleFadeMs, rippleLevel } = TUNING;
    const t = Math.min(1, Math.max(0, (now - r.start) / rippleMs));
    // Fast off the floor, slowing as it spends itself.
    const front = rippleRadius * (1 - (1 - t) ** 2);
    cellsNear(r.x, r.y, r.x, r.y, front, (col, row, x, y, d) => {
      if (d < r.front) return;
      this.light(col, row, x, y, rippleLevel * (1 - (d / rippleRadius) ** 2), rippleFadeMs, now);
    });
    r.front = front;
    if (t === 1) this.ripple = null;
  }

  /** Lights a cell, unless it is already brighter than that. */
  private light(col: number, row: number, x: number, y: number, level: number, fade: number, now: number) {
    const key = row * 4096 + col;
    let clear = this.clear.get(key);
    if (clear === undefined) this.clear.set(key, (clear = clearOfText(x, y, this.text)));
    const peak = level * clear;
    if (peak < UNSEEN) return;
    const c = this.cells.get(key);
    if (c && c.peak * Math.max(0, 1 - (now - c.at) / c.fade) ** 1.5 > peak) return;
    this.cells.set(key, { x, y, peak, at: now, fade });
  }
}
