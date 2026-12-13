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

/** Session key: set once the intro has played this visit (read in layout.tsx). */
export const HEX_INTRO_KEY = "cf-hex-intro";

/** The intro. Self-contained: it is stringified into the inline script, so it
 *  may not reference anything outside its own body. */
function hexIntro(canvas: HTMLCanvasElement | null, key: string) {
  // Latest start for a cell, and how long one cell's pop takes.
  const SPREAD_MS = 700;
  const POP_MS = 300;
  // The `.molten-hex` tile: pointy-top cells, side 9, width 16, rows 13.5
  // apart, odd rows shifted half a cell; centres at x = 8 + 16c (- 8 on odd
  // rows), y = 9 + 13.5r, measured from the layer's top-left.
  const HEX_W = 16;
  const HEX_ROW = 13.5;

  const html = document.documentElement;
  const layer = canvas && canvas.parentElement;
  if (!canvas || !layer) return;
  const hide = () => {
    html.classList.add("hex-intro-seen");
    canvas.style.display = "none";
  };
  // Already played this visit, or reduced motion: CSS has hidden the cover.
  if (html.classList.contains("hex-intro-seen")) return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let played = false;
  try {
    played = !!sessionStorage.getItem(key);
    sessionStorage.setItem(key, "1");
  } catch {}
  if (played) return hide();
  const ctx = canvas.getContext("2d");
  if (!ctx) return hide();

  // The page below may not be parsed yet, so size to the viewport, not the layer.
  const w = layer.clientWidth || window.innerWidth;
  const h = window.innerHeight;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.scale(dpr, dpr);

  // Paint the cover into the canvas, then drop the CSS one beneath it so the
  // holes cut below actually show through.
  ctx.fillStyle = getComputedStyle(html).getPropertyValue("--cf-bg").trim() || "#0b0f0f";
  ctx.fillRect(0, 0, w, h);
  canvas.style.background = "transparent";
  canvas.style.animation = "none";

  const cells: { x: number; y: number; t0: number; open: boolean }[] = [];
  for (let r = 0; 9 + HEX_ROW * (r - 1) < h; r++) {
    for (let x = r % 2 ? 0 : 8; x - 8 < w; x += HEX_W) {
      cells.push({ x, y: 9 + HEX_ROW * r, t0: Math.random() * SPREAD_MS, open: false });
    }
  }

  const start = performance.now();
  const frame = (now: number) => {
    const t = now - start;
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    for (const c of cells) {
      if (c.open) continue;
      const p = Math.min(1, Math.max(0, (t - c.t0) / POP_MS));
      if (p === 0) continue;
      // Overshoot ease, 0 -> ~1.1 -> 1. Holes only grow, so cutting the
      // current size each frame is enough.
      const q = p - 1;
      const k = 0.3 + 0.7 * (1 + 3.2 * q * q * q + 2.2 * q * q);
      ctx.moveTo(c.x, c.y - 9 * k);
      ctx.lineTo(c.x + 8 * k, c.y - 4.5 * k);
      ctx.lineTo(c.x + 8 * k, c.y + 4.5 * k);
      ctx.lineTo(c.x, c.y + 9 * k);
      ctx.lineTo(c.x - 8 * k, c.y + 4.5 * k);
      ctx.lineTo(c.x - 8 * k, c.y - 4.5 * k);
      ctx.closePath();
      if (p === 1) c.open = true;
    }
    ctx.fill();
    if (t < SPREAD_MS + POP_MS) requestAnimationFrame(frame);
    else hide();
  };
  requestAnimationFrame(frame);
}

const SCRIPT = `(${hexIntro.toString()})(document.currentScript.previousElementSibling, ${JSON.stringify(HEX_INTRO_KEY)})`;

export function HexIntro() {
  return (
    <>
      {/* The script sizes and draws into it before hydration. */}
      <canvas aria-hidden suppressHydrationWarning className="hex-intro pointer-events-none absolute left-0 top-0" />
      <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />
    </>
  );
}
