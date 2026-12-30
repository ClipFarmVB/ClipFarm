"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

/** Time constant of the easing: the fan covers ~63% of the gap in this long. */
const EASE_MS = 140;
/** Closer than this to the target counts as arrived, and the frames stop. */
const SETTLED = 0.002;
/** Where the tilt is full, as a multiple of the fan's own size. */
const REACH = 1.25;

const clamp = (n: number) => Math.max(-1, Math.min(1, n));

/**
 * The hero's card stack, leaning slightly towards the cursor (CF-73).
 *
 * It listens on the closest `[data-tilt-area]`, the whole hero, rather than on
 * the cards, so the fan answers while the visitor is still reading the
 * headline; leaving that area settles it back. The pointer only moves a
 * target. A frame loop eases two custom properties towards it and stops once
 * they arrive, so nothing re-renders and an idle page schedules no frames. The
 * angles live in `.hero-tilt-card` in globals.css.
 *
 * A finger is ignored, as it has no resting position to lean towards.
 */
export function HeroTilt({
  children, className, style,
}: { children: ReactNode; className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stack = ref.current;
    const area = stack?.closest<HTMLElement>("[data-tilt-area]");
    if (!stack || !area) return;

    const target = { x: 0, y: 0 };
    const now = { x: 0, y: 0 };
    let frame = 0;
    let last = 0;

    const step = (time: number) => {
      // Real elapsed time, so the feel is the same at 60Hz and 144Hz; capped,
      // so a stalled tab does not jump when it comes back.
      const k = 1 - Math.exp(-Math.min(time - last, 50) / EASE_MS);
      last = time;
      now.x += (target.x - now.x) * k;
      now.y += (target.y - now.y) * k;
      const arrived =
        Math.abs(target.x - now.x) < SETTLED && Math.abs(target.y - now.y) < SETTLED;
      if (arrived) Object.assign(now, target);
      stack.style.setProperty("--tilt-x", now.x.toFixed(4));
      stack.style.setProperty("--tilt-y", now.y.toFixed(4));
      frame = arrived ? 0 : requestAnimationFrame(step);
    };
    const wake = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      const fan = stack.getBoundingClientRect();
      if (!fan.width) return; // hidden below lg
      // -1 to 1 around the fan's own centre, full just past its edges: the lean
      // changes most over the cards, and simply holds over the headline.
      const reach = REACH * 0.5;
      target.x = clamp((e.clientX - (fan.left + fan.width / 2)) / (fan.width * reach));
      target.y = clamp((e.clientY - (fan.top + fan.height / 2)) / (fan.height * reach));
      wake();
    };
    const onLeave = () => {
      target.x = 0;
      target.y = 0;
      wake();
    };

    area.addEventListener("pointermove", onMove);
    area.addEventListener("pointerleave", onLeave);
    return () => {
      area.removeEventListener("pointermove", onMove);
      area.removeEventListener("pointerleave", onLeave);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={ref} className={className} style={style} aria-hidden>
      {children}
    </div>
  );
}
