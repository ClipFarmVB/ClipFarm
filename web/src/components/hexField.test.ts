import { describe, expect, it } from "vitest";

import { cellCentre, cellsNear, clearOfText, HexField, shareOf, TUNING, type Rect } from "./hexField";

/** Steps the field every 16ms over [from, to]; returns the last step's cells. */
function run(field: HexField, from: number, to: number) {
  let cells = field.step(from);
  for (let t = from + 16; t <= to; t += 16) cells = field.step(t);
  return cells;
}

describe("the grid", () => {
  it("puts cell centres where the .molten-hex tile draws them", () => {
    expect(cellCentre(0, 0)).toEqual({ x: 8, y: 9 });
    expect(cellCentre(3, 0)).toEqual({ x: 56, y: 9 });
    expect(cellCentre(1, 1)).toEqual({ x: 16, y: 22.5 }); // odd row, half a cell left
    expect(cellCentre(0, 2)).toEqual({ x: 8, y: 36 }); // one 27px tile down
  });

  it("finds every cell within the radius, and no other", () => {
    const [px, py, radius] = [205, 131, 58];
    const found = new Set<string>();
    cellsNear(px, py, radius, (col, row, x, y, d) => {
      expect({ x, y }).toEqual(cellCentre(col, row));
      expect(d).toBeCloseTo(Math.hypot(x - px, y - py));
      found.add(`${col},${row}`);
    });
    const expected = new Set<string>();
    for (let row = 0; row < 40; row++) {
      for (let col = 0; col < 40; col++) {
        const { x, y } = cellCentre(col, row);
        if (Math.hypot(x - px, y - py) <= radius) expected.add(`${col},${row}`);
      }
    }
    expect(found).toEqual(expected);
  });
});

describe("HexField", () => {
  it("raises the cells around the pointer, each to its own height, and holds them there", () => {
    const field = new HexField();
    const { x, y } = cellCentre(10, 7);
    field.moveTo(x, y);
    const cells = run(field, 0, 1000);

    expect(field.active).toBe(false); // the loop can stop with them standing
    expect(cells.find((c) => c.x === x && c.y === y)!.level).toBeCloseTo(shareOf(10, 7));
    expect(cells.every((c) => Math.hypot(c.x - x, c.y - y) <= TUNING.radius)).toBe(true);
    const near = cells.filter((c) => Math.hypot(c.x - x, c.y - y) < 20).map((c) => c.level);
    expect(near).toHaveLength(7);
    expect(Math.max(...near) - Math.min(...near)).toBeGreaterThan(0.2);
  });

  it("gives every cell a fixed share between the least and all of the height", () => {
    for (let i = 0; i < 500; i++) {
      const share = shareOf(i % 25, Math.floor(i / 25));
      expect(share).toBeGreaterThanOrEqual(TUNING.leastShare);
      expect(share).toBeLessThanOrEqual(1);
      expect(shareOf(i % 25, Math.floor(i / 25))).toBe(share);
    }
  });

  it("eases up rather than jumping, and sinks completely once the pointer leaves", () => {
    const field = new HexField();
    field.moveTo(200, 200);
    const top = (cells: { level: number }[]) => Math.max(...cells.map((c) => c.level));
    const first = top(field.step(0));
    const standing = top(run(field, 16, 800));
    expect(first).toBeLessThan(standing / 2);

    field.leave();
    expect(top(run(field, 816, 880))).toBeLessThan(standing);
    expect(field.active).toBe(true);
    expect(run(field, 896, 2600)).toEqual([]);
    expect(field.active).toBe(false);
  });

  it("does not count the time it slept as movement", () => {
    const field = new HexField();
    field.moveTo(200, 200);
    run(field, 0, 1000);
    field.sleep();
    field.moveTo(600, 200);
    const fresh = field.step(60_000).filter((c) => c.x > 500);
    expect(Math.max(...fresh.map((c) => c.level))).toBeLessThan(0.4);
  });

  it("returns the cells back to front", () => {
    const field = new HexField();
    field.moveTo(300, 300);
    field.step(0);
    field.moveTo(260, 240);
    const cells = field.step(16);
    for (let i = 1; i < cells.length; i++) expect(cells[i].y).toBeGreaterThanOrEqual(cells[i - 1].y);
  });

  it("sends one wave outward, then stops", () => {
    const field = new HexField();
    field.hit(400, 400, 0);
    let furthest = 0;
    let early = 0;
    for (let t = 0; t < TUNING.waveMs; t += 16) {
      const reach = Math.max(0, ...field.step(t).map((c) => Math.hypot(c.x - 400, c.y - 400)));
      furthest = Math.max(furthest, reach);
      if (t < 100) early = furthest;
    }
    expect(early).toBeLessThan(furthest / 2);
    expect(furthest).toBeGreaterThan(TUNING.waveRadius * 0.7);
    expect(furthest).toBeLessThanOrEqual(TUNING.waveRadius + TUNING.waveWidth);
    expect(run(field, TUNING.waveMs, TUNING.waveMs + 1800)).toEqual([]);
    expect(field.active).toBe(false);
  });
});

describe("text", () => {
  const line: Rect = { left: 100, top: 100, right: 300, bottom: 124 };

  it("never has a tile over it, from the pointer or a wave", () => {
    const field = new HexField();
    field.setText([line]);
    field.moveTo(200, 135);
    field.hit(320, 112, 0);
    let seen = 0;
    for (let t = 0; t < 900; t += 16) {
      for (const c of field.step(t)) {
        seen++;
        const top = c.y - 9 - TUNING.height * c.level;
        expect(c.x + 8 > line.left && c.x - 8 < line.right && c.y + 9 > line.top && top < line.bottom).toBe(false);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("eases back to full height away from it, further below than above", () => {
    const below = 124 + 9 + TUNING.height;
    expect(clearOfText(200, 112, [line])).toBe(0);
    expect(clearOfText(200, below, [line])).toBe(0);
    expect(clearOfText(200, below + TUNING.textEase / 2, [line])).toBeCloseTo(0.5);
    expect(clearOfText(200, below + TUNING.textEase, [line])).toBe(1);
    expect(clearOfText(200, 100 - 9 - TUNING.textEase, [line])).toBe(1);
    expect(clearOfText(200, 112, [])).toBe(1);
  });
});
