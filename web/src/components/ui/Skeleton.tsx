import { cn } from "@/lib/utils";

interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className }: SkeletonProps) {
  return <div className={cn("skeleton", className)} />;
}

export function ClipCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="skeleton aspect-video w-full" />
      <div className="px-3 py-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <div className="skeleton h-3 w-16 rounded" />
          <div className="skeleton h-3 w-10 rounded" />
        </div>
      </div>
    </div>
  );
}

export function GameRowSkeleton() {
  return (
    <div className="flex items-center gap-4 py-3">
      <div className="skeleton aspect-video w-28 shrink-0 rounded-md" />
      <div className="flex-1 space-y-2">
        <div className="skeleton h-4 w-40 max-w-full rounded" />
        <div className="skeleton h-3 w-24 rounded" />
      </div>
      <div className="skeleton hidden h-5 w-40 rounded sm:block" />
    </div>
  );
}
