// The state behind HexCursor: which honeycomb cells are raised, and how high.
// No DOM and no clock of its own, so it can be tested as is.
//
// All positions are in the backdrop layer's own coordinates, in CSS pixels
// from its top-left, on the `.molten-hex` grid: pointy-top cells, side 9,
// width 16, rows 13.5 apart, odd rows shifted half a cell left.

export const HEX_W = 16;
export const HEX_ROW = 13.5;
export const HEX_SIDE = 9;

/** The whole design is in these numbers. */
export const TUNING = {
  /** How far from the pointer cells rise, and how high the tallest goes. */
  radius: 88,
  height: 17,
  /** Each cell rises to its own fixed share of its height, between this and
   *  all of it. When neighbours rise alike, each hides the walls of the one
   *  behind, and the result reads as a pale glow rather than as tiles. */
  leastShare: 0.3,
  /** Easing time constants: up quickly, down more slowly. */
  riseMs: 70,
  fallMs: 190,
  /** The wave from a click: its reach, how long it takes to get there, the
   *  half-width of its crest, and its height next to the pointer's. */
  waveRadius: 280,
  waveMs: 800,
  waveWidth: 34,
  waveLevel: 0.85,
  /** Cells touching text stay flat, easing back to full over this distance. */
  textEase: 26,
};

/** Closer than this to where it is going, a cell has arrived. */
const ARRIVED = 0.004;
/** Lower than this a cell is flat, and not worth drawing. */
const FLAT = 0.01;

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Cell {
  /** Its place in the grid, which also sorts back to front. */
  key: number;
  x: number;
  y: number;
  /** How raised it is now, and where it is going (0..1). */
  level: number;
  target: number;
}

export function cellCentre(col: number, row: number) {
  return { x: HEX_W / 2 + HEX_W * col - (row % 2 ? HEX_W / 2 : 0), y: HEX_SIDE + HEX_ROW * row };
}

/** Calls `visit` for every cell whose centre is within `radius` of a point,
 *  with its distance from it. */
export function cellsNear(
  px: number, py: number, radius: number,
  visit: (col: number, row: number, x: number, y: number, distance: number) => void,
) {
  const firstRow = Math.max(0, Math.ceil((py - radius - HEX_SIDE) / HEX_ROW));
  const lastRow = Math.floor((py + radius - HEX_SIDE) / HEX_ROW);
  for (let row = firstRow; row <= lastRow; row++) {
    const { x: x0, y } = cellCentre(0, row);
    const lastCol = Math.floor((px + radius - x0) / HEX_W);
    for (let col = Math.max(0, Math.ceil((px - radius - x0) / HEX_W)); col <= lastCol; col++) {
      const x = x0 + HEX_W * col;
      const distance = Math.hypot(x - px, y - py);
      if (distance <= radius) visit(col, row, x, y, distance);
    }
  }
}

/** How far a cell may rise given the text on the page: 0 when it touches a
 *  line of text, 1 well clear of it. Secondary text on the backdrop's bands
 *  sits just above AA, so nothing may move or lighten behind it. */
export function clearOfText(x: number, y: number, text: Rect[]): number {
  let nearest = Infinity;
  for (const r of text) {
    // The gap between the cell's own box and the text's. The box includes the
    // room above that a raised cell moves up into.
    const gx = Math.max(r.left - x, x - r.right, 0);
    const gy = Math.max(r.top - y, y - TUNING.height - r.bottom, 0);
    nearest = Math.min(nearest, Math.hypot(Math.max(0, gx - HEX_W / 2), Math.max(0, gy - HEX_SIDE)));
    if (nearest === 0) return 0;
  }
  return Math.min(1, nearest / TUNING.textEase);
}

/** A cell's own share of the full height: scattered, but always the same. */
export function shareOf(col: number, row: number): number {
  const n = Math.sin(col * 127.1 + row * 311.7) * 43758.5453;
  return TUNING.leastShare + (1 - TUNING.leastShare) * (n - Math.floor(n));
}

export class HexField {
  private cells = new Map<number, Cell>();
  /** Text clearance times share, worked out once per cell. */
  private limits = new Map<number, number>();
  private text: Rect[] = [];
  private pointer: { x: number; y: number } | null = null;
  private wave: { x: number; y: number; start: number } | null = null;
  private last: number | null = null;
  private moving = false;

  /** Is anything still on its way? When not, the loop can stop, even with
   *  cells standing under a pointer at rest. */
  get active() {
    return this.moving || this.wave !== null;
  }

  setText(text: Rect[]) {
    this.text = text;
    this.limits.clear();
  }

  /** The pointer is at (x, y), and stays there until told otherwise. */
  moveTo(x: number, y: number) {
    this.pointer = { x, y };
  }

  /** The pointer has left; everything sinks. */
  leave() {
    this.pointer = null;
  }

  /** One wave from (x, y), taking over from any still spreading. */
  hit(x: number, y: number, now: number) {
    this.wave = { x, y, start: now };
  }

  reset() {
    this.cells.clear();
    this.limits.clear();
    this.wave = null;
    this.pointer = null;
    this.sleep();
  }

  /** The loop is stopping, so the time until it restarts is not elapsed time. */
  sleep() {
    this.last = null;
    this.moving = false;
  }

  /** Moves every cell on to `now` and returns the raised ones, back to front. */
  step(now: number): Cell[] {
    // A stalled tab does not jump when it comes back.
    const dt = this.last === null ? 16 : Math.min(50, now - this.last);
    this.last = now;

    for (const c of this.cells.values()) c.target = 0;
    if (this.pointer) {
      const { radius } = TUNING;
      cellsNear(this.pointer.x, this.pointer.y, radius, (col, row, x, y, d) => {
        const k = 1 - d / radius;
        this.raise(col, row, x, y, k * k * (3 - 2 * k));
      });
    }
    this.spread(now);

    this.moving = false;
    const up = 1 - Math.exp(-dt / TUNING.riseMs);
    const down = 1 - Math.exp(-dt / TUNING.fallMs);
    for (const [key, c] of this.cells) {
      c.level += (c.target - c.level) * (c.target > c.level ? up : down);
      if (Math.abs(c.target - c.level) < ARRIVED) c.level = c.target;
      else this.moving = true;
      if (c.level < FLAT && c.target < FLAT) this.cells.delete(key);
    }
    if (!this.cells.size) this.moving = false;
    return [...this.cells.values()].sort((a, b) => a.key - b.key);
  }

  private spread(now: number) {
    if (!this.wave) return;
    const { waveRadius, waveMs, waveWidth, waveLevel } = TUNING;
    const { x: wx, y: wy, start } = this.wave;
    const t = Math.max(0, (now - start) / waveMs);
    if (t >= 1) {
      this.wave = null;
      return;
    }
    // Fast off the floor, slowing and sinking as it spends itself.
    const front = waveRadius * (1 - (1 - t) ** 2);
    cellsNear(wx, wy, front + waveWidth, (col, row, x, y, d) => {
      const off = Math.abs(d - front) / waveWidth;
      if (off < 1) this.raise(col, row, x, y, waveLevel * (1 - off * off) * (1 - t));
    });
  }

  /** Sends a cell to `level` of its own limit, unless it is going higher. */
  private raise(col: number, row: number, x: number, y: number, level: number) {
    const key = row * 4096 + col;
    let limit = this.limits.get(key);
    if (limit === undefined) {
      this.limits.set(key, (limit = clearOfText(x, y, this.text) * shareOf(col, row)));
    }
    const target = level * limit;
    if (target < FLAT) return;
    const c = this.cells.get(key);
    if (c) c.target = Math.max(c.target, target);
    else this.cells.set(key, { key, x, y, level: 0, target });
  }
}
