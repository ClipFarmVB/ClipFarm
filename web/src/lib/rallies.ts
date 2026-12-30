import type { Game, RallyMark } from "@/lib/api";

/** How many of a game's plays count as Top plays (DESIGN.md). */
const TOP_PLAYS = 5;
/** The height, in percent, of a game's lowest score and of an unscored rally. */
const FLOOR = 35;

export interface RallyBlock {
  /** Percent of the game's length. */
  left: number;
  width: number;
  /** Percent of the strip's height. */
  height: number;
  top: boolean;
}

/**
 * Where each rally goes in the strip, by the rules in DESIGN.md ("The rally
 * strip"): heights run from the game's own lowest score to its own highest, so
 * a quiet game still shows which of its plays was best.
 */
export function rallyBlocks(marks: RallyMark[], duration: number | null | undefined): RallyBlock[] {
  const lastEnd = marks.reduce((end, m) => Math.max(end, m[1]), 0);
  // A clip can end past the recorded length, which is rounded and probed
  // separately; the strip must still hold it.
  const length = Math.max(duration ?? 0, lastEnd);
  if (length <= 0) return [];

  const scored = marks
    .map((mark, i) => ({ i, score: mark[2] }))
    .filter((s): s is { i: number; score: number } => s.score != null);
  const low = Math.min(...scored.map((s) => s.score));
  const high = Math.max(...scored.map((s) => s.score));
  // The sort is stable and marks arrive in time order, so a tie goes to the
  // earlier play.
  const top = new Set(
    [...scored].sort((a, b) => b.score - a.score).slice(0, TOP_PLAYS).map((s) => s.i),
  );

  return marks.map(([start, end, score], i) => ({
    left: (start / length) * 100,
    width: ((end - start) / length) * 100,
    height:
      score == null ? FLOOR
      : high === low ? 100
      : FLOOR + ((score - low) / (high - low)) * (100 - FLOOR),
    top: top.has(i),
  }));
}

/** The best play's score out of 100, or null when nothing was scored. */
export function bestScore(marks: RallyMark[]): number | null {
  const scores = marks.flatMap((m) => (m[2] == null ? [] : [m[2]]));
  return scores.length ? Math.round(Math.max(...scores) * 100) : null;
}

/**
 * The game the Library opens with: the newest finished one that has plays to
 * show. The demo copy leads only until the user has a game of their own.
 * `games` is newest first, as the api returns it.
 */
export function newestGame(games: Game[]): Game | null {
  const shown = games.filter((g) => g.status === "ready" && (g.rally_marks?.length ?? 0) > 0);
  return shown.find((g) => !g.is_sample) ?? shown[0] ?? null;
}

/** `31:04`, or `1:12:08` from an hour up. */
export function formatLength(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
