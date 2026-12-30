"use client";

import { useEffect, useRef, useState } from "react";

/** How long the loop fades out over its still; matches `duration-150` below. */
const FADE_MS = 150;

/**
 * The moving picture of one sample card, laid over its still (CF-73).
 *
 * The still is never removed: the loop sits on top at zero opacity until the
 * browser reports it is really playing, so a slow or failed download shows the
 * still and never a black box. It fills the same box, so nothing shifts.
 *
 * SampleOutput mounts this only once it wants the bytes, and keeps it mounted
 * after that so a second look starts at once.
 */
export function ClipLoop({
  src, active, once, onVisible, onEnded, onBlocked,
}: {
  src: string;
  active: boolean;
  /** Play through one time and report `onEnded`, instead of looping. */
  once: boolean;
  /** The picture is now really moving, so the card can drop its play glyph. */
  onVisible: () => void;
  onEnded: () => void;
  /** The browser refused to play it, or the file failed. */
  onBlocked: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);

  // The latest callback without re-running the effect below, which would
  // restart playback every time the parent renders.
  const blocked = useRef(onBlocked);
  useEffect(() => { blocked.current = onBlocked; });

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (active) {
      let current = true;
      video.play()?.catch((err: unknown) => {
        // A quick leave pauses a pending play(), which rejects as AbortError.
        // That is the normal path of sweeping across the row, not a refusal.
        if (current && (err as Error)?.name !== "AbortError") blocked.current();
      });
      return () => { current = false; };
    }
    video.pause();
    // Rewind once faded out, not before, or the fade would show the jump. A
    // return within the fade cancels this and carries on from the same frame.
    const rewind = setTimeout(() => { video.currentTime = 0; }, FADE_MS + 50);
    return () => clearTimeout(rewind);
  }, [active]);

  return (
    <video
      ref={ref}
      src={src}
      muted
      playsInline
      loop={!once}
      preload="auto"
      disablePictureInPicture
      aria-hidden
      tabIndex={-1}
      onPlaying={() => { setReady(true); onVisible(); }}
      onEnded={onEnded}
      onError={() => { if (active) onBlocked(); }}
      className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 ease-out ${active && ready ? "opacity-100" : "opacity-0"}`}
    />
  );
}
