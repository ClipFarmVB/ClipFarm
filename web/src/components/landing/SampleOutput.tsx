"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ClipLoop } from "@/components/landing/ClipLoop";
import { MockClipCard, type MockClip } from "@/components/landing/MockClipCard";

const matches = (query: string) => window.matchMedia?.(query).matches ?? false;
const reducedMotion = () => matches("(prefers-reduced-motion: reduce)");
const savesData = () =>
  (navigator as { connection?: { saveData?: boolean } }).connection?.saveData ?? false;

/** A card counts as "in view" for the touch turn once this much of it shows. */
const IN_VIEW = 0.6;

/**
 * The "what you get" grid on the landing page.
 *
 * Prop-driven so the page chooses the cards and the caption. A `MockClip` may
 * carry a short muted loop of its play (CF-73); a card without one stays a
 * still. Showing real clips from the sample game (CF-220) would still need the
 * type to grow. `label` says what the visitor is looking at — while the cards
 * are mock-ups it must say they are examples.
 *
 * One loop plays at a time, and what starts it depends on the device:
 *
 * - With a mouse, hovering a card plays it and leaving returns it to its still.
 * - Keyboard focus does the same. Enter or Space (or a click) stops it and
 *   starts it again; Escape stops it.
 * - A touch screen has no hover, so the cards in view take turns, each playing
 *   through once, and then all rest. Turns rather than "the card in view",
 *   because on a phone the 2x2 grid is in view all together. Tapping a card
 *   stops or plays it and ends the turns.
 * - With reduced motion nothing starts by itself; pressing a card still plays.
 *
 * No loop is requested until the grid is close to the screen and the browser
 * is idle, or a card is asked to play, whichever is first. Data saver skips
 * the first of those, and the touch turns with it.
 */
export function SampleOutput({ clips, label }: { clips: MockClip[]; label: string }) {
  const grid = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<{ index: number; turn: boolean } | null>(null);
  // The card whose picture is moving, which trails `active` by the load time.
  const [moving, setMoving] = useState<number | null>(null);
  // Cards whose video exists: all of them once warmed, else those asked for.
  const [warm, setWarm] = useState(false);
  const [asked, setAsked] = useState<number[]>([]);

  // The touch turns: which cards are in view, and which have had theirs.
  const inView = useRef(new Set<number>());
  const played = useRef(new Set<number>());
  const turnsOver = useRef(true);

  const play = useCallback((index: number, turn = false) => {
    setAsked((a) => (a.includes(index) ? a : [...a, index]));
    setMoving((m) => (m === index ? m : null));
    setActive({ index, turn });
  }, []);

  const stop = useCallback((index: number) => {
    setActive((a) => (a?.index === index ? null : a));
    setMoving((m) => (m === index ? null : m));
  }, []);

  const nextTurn = useCallback(() => {
    if (turnsOver.current) return;
    const next = clips.findIndex(
      (clip, i) => clip.loopSrc && inView.current.has(i) && !played.current.has(i),
    );
    if (next < 0) return;
    played.current.add(next);
    play(next, true);
  }, [clips, play]);

  // Fetch the loops when the grid is near and the browser has nothing better
  // to do, so the first hover starts from memory.
  useEffect(() => {
    if (!grid.current || typeof IntersectionObserver === "undefined") return;
    if (reducedMotion() || savesData()) return;
    let idle = 0;
    const hasIdle = "requestIdleCallback" in window; // Safari has none
    const near = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      near.disconnect();
      const start = () => setWarm(true);
      idle = hasIdle
        ? window.requestIdleCallback(start, { timeout: 1000 })
        : window.setTimeout(start, 200);
    }, { rootMargin: "200px" });
    near.observe(grid.current);
    return () => {
      near.disconnect();
      if (hasIdle) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
  }, []);

  // A card that scrolls right off stops, and on touch the turns follow what is
  // in view. `turning` is the card whose turn it is, kept here because the
  // observer needs it without re-subscribing on every play.
  const turning = useRef<number | null>(null);
  useEffect(() => { turning.current = active?.turn ? active.index : null; }, [active]);
  useEffect(() => {
    if (!grid.current || typeof IntersectionObserver === "undefined") return;
    turnsOver.current = !matches("(hover: none)") || reducedMotion() || savesData();
    const cards = Array.from(grid.current.children);
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const i = cards.indexOf(entry.target);
        if (entry.intersectionRatio >= IN_VIEW) inView.current.add(i);
        else inView.current.delete(i);
        if (!entry.isIntersecting) {
          stop(i);
          if (turning.current === i) turning.current = null;
        }
      }
      if (turning.current === null) nextTurn();
    }, { threshold: [0, IN_VIEW] });
    cards.forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [nextTurn, stop]);

  return (
    <div>
      <div ref={grid} className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        {clips.map((clip, i) => {
          const key = `${clip.action}-${clip.time}`;
          if (!clip.loopSrc) return <MockClipCard key={key} {...clip} className="w-full" />;
          const isActive = active?.index === i;
          return (
            <div key={key} className="relative">
              <MockClipCard
                {...clip}
                className="w-full"
                playing={isActive && moving === i}
                loop={(warm || asked.includes(i)) && (
                  <ClipLoop
                    src={clip.loopSrc}
                    active={isActive}
                    once={isActive && active.turn}
                    onVisible={() => { if (isActive) setMoving(i); }}
                    onEnded={() => { stop(i); nextTurn(); }}
                    onBlocked={() => stop(i)}
                  />
                )}
              />
              {/* Over the whole card rather than around it: a button may not
                  contain the card's block markup. */}
              <button
                type="button"
                aria-label={`${isActive ? "Stop" : "Play"} the ${clip.action} example`}
                className="focus-ring absolute inset-0 cursor-pointer rounded-xl"
                onPointerEnter={(e) => {
                  if (e.pointerType !== "touch" && !reducedMotion()) play(i);
                }}
                onPointerLeave={(e) => { if (e.pointerType !== "touch") stop(i); }}
                onFocus={(e) => {
                  // Only for the keyboard: a press focuses the button too, and
                  // would start here what its click is about to toggle.
                  if (e.currentTarget.matches(":focus-visible") && !reducedMotion()) play(i);
                }}
                onBlur={() => stop(i)}
                onKeyDown={(e) => { if (e.key === "Escape") stop(i); }}
                onClick={() => {
                  turnsOver.current = true;
                  if (isActive) stop(i);
                  else play(i);
                }}
              />
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-ms-xs text-foreground">{label}</p>
    </div>
  );
}
