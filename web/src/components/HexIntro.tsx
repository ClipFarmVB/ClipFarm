// The backdrop's load-in (CF-689), once per visit: the first screen starts as the bare
// page background, and the backdrop (bands and honeycomb) is uncovered one
// honeycomb cell at a time, each cell popping open at its own random moment
// over about a second.
//
// It is a cover, not a drawing: a canvas filled with `--cf-bg` over the first
// screen, with each cell cut out of it (`destination-out`) as a hexagon that
// swells from small to a touch past full size. What shows through is the real
// backdrop underneath, so there is nothing to hand off at the end; the canvas
// is just hidden. The cells are on the `.molten-hex` grid, so each hole is
// exactly one cell of the texture.
//
// It runs from an inline script placed right after the canvas, not from a
// React effect, so it starts as the HTML is parsed instead of after the app's
// JavaScript has downloaded and hydrated — seconds later on a slow phone, and
// on the dev server — while the visitor stares at the bare cover. Nothing here
// re-renders, so React never touches the canvas after the script has.
//
// Before the script runs, the canvas's own CSS background is the cover. Three
// ways out, all in CSS (globals.css, `.hex-intro`): `html.hex-intro-seen`
// (set by the anti-flash script in layout.tsx when this visit has already
// played it, and by the intro itself when it ends, so later client-side
// navigations skip it) hides it, reduced motion hides it, and if the script
// never runs it fades out on its own.
//
// React never executes a <script> it creates while rendering on the client,
// so when a client-side navigation brings in the first backdrop of the visit
// (landing on /games, then following a link to /), the inline script is inert.
// HexIntroReplay covers that case by running the same intro from an effect.

import { HexIntroReplay } from "./HexIntroReplay";
import { SCRIPT } from "./hexIntroScript";

export function HexIntro() {
  return (
    <>
      {/* The script sizes and draws into it before hydration. */}
      <canvas aria-hidden suppressHydrationWarning className="hex-intro pointer-events-none absolute left-0 top-0" />
      <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />
      <HexIntroReplay />
    </>
  );
}
