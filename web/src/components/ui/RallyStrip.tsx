import type { RallyMark } from "@/lib/api";
import { rallyBlocks } from "@/lib/rallies";
import { cn } from "@/lib/utils";

/**
 * A bar the length of the game with every kept rally where it happened: taller
 * is a better play, and the Top plays are in the rank colour (DESIGN.md). The
 * caller sets the size.
 */
export function RallyStrip({
  marks,
  duration,
  className,
}: {
  marks: RallyMark[];
  duration: number | null | undefined;
  className?: string;
}) {
  const blocks = rallyBlocks(marks, duration);
  if (blocks.length === 0) return null;
  const top = blocks.filter((b) => b.top).length;
  return (
    <div
      role="img"
      aria-label={
        `${blocks.length} ${blocks.length === 1 ? "rally" : "rallies"} across the game` +
        (top ? `, top ${top === 1 ? "play" : `${top} plays`} marked` : "")
      }
      className={cn("relative h-5 overflow-hidden border-b border-border-strong", className)}
    >
      {blocks.map((b, i) => (
        <span
          key={i}
          className={cn("absolute bottom-0 min-w-[2px]", b.top ? "bg-rank" : "bg-muted")}
          style={{ left: `min(${b.left}%, 100% - 2px)`, width: `${b.width}%`, height: `${b.height}%` }}
        />
      ))}
    </div>
  );
}
