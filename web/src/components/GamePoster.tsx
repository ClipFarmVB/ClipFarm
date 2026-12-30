"use client";

import { useState } from "react";
import type { Game } from "@/lib/api";
import { formatLength } from "@/lib/rallies";
import { cn } from "@/lib/utils";

const pathOf = (url: string | null) => url?.split("?")[0] ?? null;

/**
 * A game's picture in the Library: its best play's thumbnail, with the game's
 * length on it. No stand-in image when there is none: it says so instead.
 */
export function GamePoster({
  game,
  className,
  children,
}: {
  game: Game;
  className?: string;
  children?: React.ReactNode;
}) {
  const url = game.poster_url ?? null;
  // The link is signed afresh on every request and the Library polls while a
  // game processes, so following it would download every picture again every
  // ten seconds. Keep the one that loaded until it names a different picture.
  const [shown, setShown] = useState(url);
  const [broken, setBroken] = useState<string | null>(null);
  if (pathOf(url) !== pathOf(shown)) setShown(url);

  const src = shown && shown !== broken ? shown : null;
  return (
    <span className={cn("relative block aspect-video shrink-0 overflow-hidden bg-media", className)}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          decoding="async"
          // A kept link can outlive its signature, so try the newest before
          // giving up.
          onError={() => (shown === url ? setBroken(shown) : setShown(url))}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <span className="absolute inset-0 grid place-items-center text-[12px] leading-4 text-on-media">
          {game.status === "queued" || game.status === "processing" ? "In progress"
            : game.status === "ready" && game.clip_count ? "No picture"
            : "No clips"}
        </span>
      )}
      {src && game.original_duration ? (
        <span className="absolute bottom-1.5 right-1.5 rounded bg-media px-1.5 py-0.5 text-[12px] font-medium leading-4 text-on-media tabular-nums">
          {formatLength(game.original_duration)}
        </span>
      ) : null}
      {children}
    </span>
  );
}
