// The intro itself, kept apart from the components so the server component
// (HexIntro, which inlines it) and the client one (HexIntroReplay, which
// calls it) share one copy. See HexIntro.tsx for how it works.

/** Session key: set once the intro has played this visit (read in layout.tsx). */
export const HEX_INTRO_KEY = "cf-hex-intro";

/** The intro. Self-contained: it is stringified into the inline script, so it
 *  may not reference anything outside its own body. */
export function hexIntro(canvas: HTMLCanvasElement | null, key: string) {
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
  // Runs at most once per canvas: from the inline script on a full load, or
  // from HexIntroReplay when React rendered the canvas itself (see there).
  if (canvas.dataset.hexIntro) return;
  canvas.dataset.hexIntro = "1";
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

/** The inline script: runs the intro on the canvas just before it. */
export const SCRIPT = `(${hexIntro.toString()})(document.currentScript.previousElementSibling, ${JSON.stringify(HEX_INTRO_KEY)})`;
