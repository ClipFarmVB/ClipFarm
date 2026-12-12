import Image from "next/image";

/**
 * A static, illustrative clip card for the landing page — not a real clip.
 *
 * The thumbnail is always dark, like the video frame it stands in for, so the
 * white badge and glyph read the same in both themes; the footer uses the
 * surface tokens and follows the theme.
 *
 * Text and the play glyph are sized in `em`, so a card inherits its scale from
 * wherever it sits: the sample grid leaves it at the body size and the hero
 * stack sets a step larger (CF-681). The micro text is 0.64em but floored at
 * 12px (DESIGN.md: nothing below 12px), so in the sample grid it is 12px and
 * in the hero 12.8px; the confidence is 0.8em.
 *
 * `edgesOnly` is for the back cards of the hero fan (CF-681): the card keeps
 * its exact shape and footer bar but draws none of its text, so what shows of
 * it behind the front card is a deliberate edge rather than a half-hidden
 * percentage or the tail of a timestamp.
 *
 * `thumbSrc` puts a real frame behind the thumbnail (CF-687: the hero cards,
 * from Nelson's own game, not the sample game's footage). The gradient stays
 * underneath as the placeholder while it loads and for cards with no frame.
 * A frame is 16:9 like the box, so `object-cover` crops nothing; the scrim
 * keeps the badges readable over a bright gym. A frame card draws no play
 * glyph: the action is mid-frame, and the glyph would cover the player.
 */
export interface MockClip {
  action: string;
  confidence: number;
  time: string;
  duration: string;
  /** Gradient start for the thumbnail, e.g. `from-red-950`. */
  thumbFrom: string;
  /** A 16:9 frame under /public, e.g. `/landing/hero-spike.jpg`. */
  thumbSrc?: string;
  dotClass: string;
  confClass: string;
}

export function MockClipCard({
  action, confidence, time, duration, thumbFrom, thumbSrc, dotClass, confClass,
  className = "w-[210px]",
  edgesOnly = false,
}: MockClip & { className?: string; edgesOnly?: boolean }) {
  const text = edgesOnly ? "invisible" : "";
  return (
    <div
      className={`overflow-hidden rounded-xl border border-border bg-surface shadow-xl shadow-black/20 select-none ${className}`}
    >
      {/* Thumbnail */}
      <div className={`relative aspect-video bg-gradient-to-br ${thumbFrom} to-zinc-900 flex items-center justify-center`}>
        {thumbSrc && (
          <>
            <Image src={thumbSrc} alt="" fill sizes="370px" className="object-cover" />
            <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-black/35" />
          </>
        )}
        {/* Action badge */}
        <div className={`absolute top-2 left-2 flex items-center gap-1.5 rounded bg-black/50 backdrop-blur-sm px-2 py-0.5 ${text}`}>
          <span className={`h-1 w-1 rounded-full shrink-0 ${dotClass}`} />
          <span className="text-[max(0.75rem,0.64em)] font-semibold uppercase tracking-widest text-white/70">
            {action}
          </span>
        </div>
        {/* Play button — placeholder cards only; on a frame it would sit on the player */}
        {!thumbSrc && (
          <div className="flex h-[2.25em] w-[2.25em] items-center justify-center rounded-full bg-white/8 border border-white/12">
            <svg className="ml-0.5 h-[0.875em] w-[0.875em] fill-white/50" viewBox="0 0 24 24" aria-hidden>
              <path d="M8 5v14l11-7z" />
            </svg>
          </div>
        )}
        {/* Duration */}
        <div className={`absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[max(0.75rem,0.64em)] font-medium text-white/75 tabular-nums ${text}`}>
          {duration}
        </div>
      </div>
      {/* Footer */}
      <div className="flex items-center justify-between px-2.5 py-2 border-t border-border">
        <span className={`text-[0.8em] font-semibold tabular-nums ${confClass} ${text}`}>
          {confidence}%
        </span>
        <span className={`text-[max(0.75rem,0.64em)] text-subtle tabular-nums ${text}`}>{time}</span>
      </div>
    </div>
  );
}
