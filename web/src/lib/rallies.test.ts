import { describe, expect, it } from "vitest";
import type { RallyMark } from "@/lib/api";
import { bestScore, formatLength, rallyBlocks } from "@/lib/rallies";

const marks = (...scores: (number | null)[]): RallyMark[] =>
  scores.map((s, i) => [i * 10, i * 10 + 5, s]);

describe("rallyBlocks", () => {
  it("places rallies along the game and scales heights to its own scores", () => {
    const [a, b, c] = rallyBlocks(marks(0.5, 0.7, 0.6), 100);
    expect(a).toMatchObject({ left: 0, width: 5, height: 35 });
    expect(b).toMatchObject({ left: 10, height: 100 });
    expect(c.height).toBeCloseTo(67.5);
  });

  it("marks five top plays, a tie going to the earlier", () => {
    const top = rallyBlocks(marks(0.6, 0.9, 0.9, 0.9, 0.9, 0.6), 100).map((b) => b.top);
    expect(top).toEqual([true, true, true, true, true, false]);
  });

  it("draws an unscored rally low and never as a top play", () => {
    const [unscored, scored] = rallyBlocks(marks(null, 0.8), 100);
    expect(unscored).toMatchObject({ height: 35, top: false });
    expect(scored).toMatchObject({ height: 100, top: true });
    expect(rallyBlocks(marks(null, null), 100).some((b) => b.top)).toBe(false);
  });

  it("falls back to the last clip's end, and draws nothing with no rallies", () => {
    expect(rallyBlocks(marks(0.5, 0.6), null)[1]).toMatchObject({ width: (5 / 15) * 100 });
    expect(rallyBlocks([], 100)).toEqual([]);
    expect(rallyBlocks([], null)).toEqual([]);
  });
});

it("scores out of 100, or null when nothing was scored", () => {
  expect(bestScore(marks(null, 0.944, 0.5))).toBe(94);
  expect(bestScore(marks(null))).toBeNull();
});

it("formats a game's length", () => {
  expect(formatLength(1864)).toBe("31:04");
  expect(formatLength(4328)).toBe("1:12:08");
});
