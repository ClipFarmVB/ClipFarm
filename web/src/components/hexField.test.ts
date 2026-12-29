import { describe, expect, it } from "vitest";

import { cellCentre, cellsNear, clearOfText, HexField, TUNING, type Rect } from "./hexField";

/** The lit cells at `now`, brightest first. */
function lit(field: HexField, now: number) {
  const cells: { x: number; y: number; level: number }[] = [];
  field.step(now, (x, y, level) => cells.push({ x, y, level }));
  return cells.sort((a, b) => b.level - a.level);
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
    cellsNear(px, py, px, py, radius, (col, row, x, y, d) => {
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
  it("lights the cell under the pointer brightest, and fades it out completely", () => {
    const field = new HexField();
    const { x, y } = cellCentre(10, 7);
    field.moveTo(x + 2, y - 3, 0);

    const start = lit(field, 0);
    expect(start[0]).toMatchObject({ x, y });
    expect(lit(field, TUNING.fadeMs / 2)[0].level).toBeLessThan(start[0].level / 2);
    expect(lit(field, TUNING.fadeMs)).toEqual([]);
    expect(field.active).toBe(false);
  });

  it("leaves no gaps in the trail of a fast sweep", () => {
    const field = new HexField();
    field.moveTo(100, 200, 0);
    field.moveTo(700, 200, 16);
    const xs = lit(field, 16).filter((c) => Math.abs(c.y - 200) < 14 && c.level > 0.5).map((c) => c.x);
    for (let x = 100; x <= 700; x += 16) expect(xs.some((cx) => Math.abs(cx - x) <= 16)).toBe(true);
  });

  it("does not draw a trail across a jump, or from where the pointer left", () => {
    const field = new HexField();
    field.moveTo(100, 100, 0);
    field.moveTo(100, 2100, 16);
    field.lift();
    field.moveTo(500, 2100, 32);
    const cells = lit(field, 32);
    expect(cells.some((c) => c.y > 300 && c.y < 1900)).toBe(false);
    expect(cells.some((c) => c.x > 200 && c.x < 400)).toBe(false);
  });

  it("stays out while the pointer is still", () => {
    const field = new HexField();
    field.moveTo(100, 100, 0);
    for (let t = 16; t <= 600; t += 16) {
      field.moveTo(100, 100, t);
      lit(field, t);
    }
    expect(field.active).toBe(false);
  });

  it("sends one ripple outward, then stops", () => {
    const field = new HexField();
    field.hit(400, 400, 0);
    let front = 0;
    for (let t = 16; t < TUNING.rippleMs; t += 16) {
      const reach = Math.max(0, ...lit(field, t).map((c) => Math.hypot(c.x - 400, c.y - 400)));
      if (t < TUNING.rippleMs / 2) expect(reach).toBeGreaterThanOrEqual(front);
      front = Math.max(front, reach);
    }
    expect(front).toBeGreaterThan(TUNING.rippleRadius * 0.8);
    expect(front).toBeLessThanOrEqual(TUNING.rippleRadius);
    lit(field, TUNING.rippleMs);
    expect(lit(field, TUNING.rippleMs + TUNING.rippleFadeMs)).toEqual([]);
    expect(field.active).toBe(false);
  });
});

describe("text", () => {
  const line: Rect = { left: 100, top: 100, right: 300, bottom: 124 };

  it("is never lit behind: no cell that touches it lights, from the pointer or a ripple", () => {
    const field = new HexField();
    field.setText([line]);
    field.moveTo(200, 112, 0);
    field.moveTo(210, 112, 1);
    field.hit(320, 112, 1);
    for (let t = 1; t < 700; t += 16) {
      for (const c of lit(field, t)) {
        const touches = c.x + 8 > line.left && c.x - 8 < line.right && c.y + 9 > line.top && c.y - 9 < line.bottom;
        expect(touches).toBe(false);
      }
    }
  });

  it("eases back to full light away from it", () => {
    expect(clearOfText(200, 112, [line])).toBe(0);
    expect(clearOfText(200, 124 + 9 + TUNING.textEase / 2, [line])).toBeCloseTo(0.5);
    expect(clearOfText(200, 124 + 9 + TUNING.textEase, [line])).toBe(1);
    expect(clearOfText(200, 112, [])).toBe(1);
  });
});
