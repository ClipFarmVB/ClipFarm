"use client";

import { useEffect, useRef, useState } from "react";
import { ClipLoop } from "@/components/landing/ClipLoop";
import { MockClipCard, type MockClip } from "@/components/landing/MockClipCard";

/** Grace before a leave counts. The card tilts and floats under the cursor, so
 *  its edge can slip out from beneath a pointer that has not moved. */
const LEAVE_MS = 120;

/**
 * The front card of the hero fan, playing its loop while a mouse is over it
 * (CF-73). A click stops it and starts it again.
 *
 * Mouse only. The fan is `aria-hidden` decoration, so nothing in it may take
 * focus, and it is not shown below `lg`; the same behaviour is reachable by
 * keyboard and touch in SampleOutput's grid.
 *
 * This card is on the first screen, so being near it says nothing about
 * intent. The loop is fetched when the pointer enters the hero, which gives it
 * a head start on the hover without costing a visitor who never goes there.
 */
export function HeroClipCard(clip: MockClip) {
  const ref = useRef<HTMLDivElement>(null);
  const leaving = useRef(0);
  const [warm, setWarm] = useState(false);
  const [active, setActive] = useState(false);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    const area = ref.current?.closest<HTMLElement>("[data-tilt-area]");
    const onEnter = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      setWarm(true);
    };
    area?.addEventListener("pointerenter", onEnter);
    return () => {
      area?.removeEventListener("pointerenter", onEnter);
      window.clearTimeout(leaving.current);
    };
  }, []);

  const play = () => { setWarm(true); setActive(true); };
  const stop = () => { setActive(false); setMoving(false); };

  return (
    <div
      ref={ref}
      className="cursor-pointer"
      onPointerEnter={(e) => {
        window.clearTimeout(leaving.current);
        if (e.pointerType === "touch") return;
        if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
        play();
      }}
      onPointerLeave={() => {
        window.clearTimeout(leaving.current);
        leaving.current = window.setTimeout(stop, LEAVE_MS);
      }}
      onClick={() => (active ? stop() : play())}
    >
      <MockClipCard
        {...clip}
        className="w-full"
        playing={active && moving}
        loop={warm && clip.loopSrc && (
          <ClipLoop
            src={clip.loopSrc}
            active={active}
            once={false}
            onVisible={() => { if (active) setMoving(true); }}
            onEnded={stop}
            onBlocked={stop}
          />
        )}
      />
    </div>
  );
}
