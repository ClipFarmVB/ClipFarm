"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";

// The site background for the public pages (CF-679): the match ball's
// signature swoosh — three long red, white and green bands in one gentle
// S-sweep down the page — with a fine honeycomb texture embossed over it.
//
// Design choices, and why:
//
// - One continuous composition, not tiles. Three bands run the full height
//   of the page as a single S, so there is no junction anywhere. An earlier
//   version stacked one face of the ball per screen; every place two faces
//   met put a hard seam with small shapes in it, and the seam blocks,
//   triangles and edge slivers that make sense on a sphere read as shards on
//   a flat page. The honeycomb now carries "this is the ball", so the colour
//   can be simple.
// - Every edge is from one curve family. The four edges are the same cubic
//   shifted sideways, by a lot at the control points and a little at the
//   ends, so the bands nest, run roughly parallel, are wide through the
//   middle of the sweep and taper towards the top and bottom of the page.
//   The taper is the one quality of the real panels kept.
// - The drawing keeps its own proportions. It is a 1000x1600 field drawn once
//   over the whole layer with `xMidYMid slice`, so it is scaled to cover the
//   page and cropped, never stretched: the curves are the same at 375px and
//   1440px wide, just framed differently. A short wide page (login on a
//   desktop) shows the middle of the sweep, where the bands cross the screen
//   diagonally; a phone shows a tall centre strip, with the red band entering
//   top-left, the white crossing, and the green leaving bottom-right; the
//   desktop landing sees nearly the whole S.
// - Tinted, not painted. The colours are the token tints in globals.css
//   (`--cf-ball-*`), around 15% alpha in the light theme and 18% in the dark,
//   so cream reads as a blush and a mint and near-black reads as wine and
//   forest, and the content keeps its contrast on top of them.
// - The honeycomb is a tiled 16x27 SVG, not an image; see `.molten-hex`.
// - The colour snaps to the honeycomb (hex-swirl preview). Each band is drawn
//   as the whole cells of the honeycomb whose centres fall inside it, on the
//   same pixel grid as the `.molten-hex` tile, so every band edge runs along
//   cell walls instead of cutting through cells. That grid is in CSS pixels
//   from the layer's top-left, so the layer is measured and the cells are
//   laid out in pixels; the S itself is still the 1000x1600 field framed with
//   the `xMidYMid slice` rule, just applied by hand to each cell centre.
//
// The paths are hand-drawn Béziers, not traced from any ball. No marks or
// text: the ball's artwork is Molten's trade dress and this only evokes it.
//
// The layer scrolls with the page. It is `absolute inset-0` inside the root
// layout's `<main>`, which is `relative` and `min-h-screen`, so the layer is
// exactly as tall as the document. From `lg` the sidebar is a permanent 220px
// column and `<main>` starts past it, so the layer does too. Nothing in the
// layer animates. Mount it as a direct child of the page, outside any
// `.fade-up` root, so the only positioned ancestor is `<main>`.

export function MoltenBackdrop() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const paths = useMemo(() => (size ? hexBands(size.w, size.h) : null), [size]);

  return (
    <div
      ref={ref}
      aria-hidden
      data-testid="molten-backdrop"
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
    >
      {paths && (
        <svg className="absolute inset-0" width={size!.w} height={size!.h} fill="none">
          <path className="molten-red" d={paths[0]} />
          <path className="molten-white" d={paths[1]} />
          <path className="molten-green" d={paths[2]} />
        </svg>
      )}
      <div className="molten-hex absolute inset-0" />
    </div>
  );
}

// Geometry. The base S runs from the top of the field, right of centre, to
// the bottom, left of centre, bulging right in its upper half and left in
// its lower half. Edge i is the base with its control points shifted by
// `i * MID_SHIFT` and its end points by `i * END_SHIFT`, centred so the group
// sits on the base; a band is the area between edges i and i + 1.

const FIELD_W = 1000;
const FIELD_H = 1600;

/** The base S: start, two controls, end. */
const BASE: [number, number][] = [
  [650, 0],
  [980, 560],
  [20, 1040],
  [350, FIELD_H],
];

/** Sideways shift between neighbouring edges at the controls (band width
 *  through the middle) and at the ends (band width where the page crops it). */
const MID_SHIFT = 230;
const END_SHIFT = 56;

// The honeycomb, matching `.molten-hex`: pointy-top cells of side 9 and
// width 16, rows 13.5px apart, every other row shifted half a cell. Row r's
// centres sit at y = 9 + 13.5r and x = 8 + 16c, less 8 on odd rows.
const HEX_W = 16;
const HEX_ROW = 13.5;
/** One cell from its top vertex, clockwise, in relative commands. */
const HEX = "l8 4.5v9l-8 4.5l-8-4.5v-9z";

/** Base S at parameter t: [x, y] in field units. */
function baseAt(t: number): [number, number] {
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [
    BASE.reduce((a, [x], k) => a + w[k] * x, 0),
    BASE.reduce((a, [, y], k) => a + w[k] * y, 0),
  ];
}

/** Gap between neighbouring edges at parameter t (the band width there). */
function shiftAt(t: number): number {
  const u = 1 - t;
  return (u * u * u + t * t * t) * END_SHIFT + (3 * u * u * t + 3 * u * t * t) * MID_SHIFT;
}

/** Which band (0..2) a field point is in, or -1. Every edge is the base S
 *  moved sideways, so all four share y(t): find t for fy, then compare x. */
function bandAt(fx: number, fy: number): number {
  if (fy < 0 || fy > FIELD_H) return -1;
  let lo = 0;
  let hi = 1;
  for (let n = 0; n < 24; n++) {
    const mid = (lo + hi) / 2;
    if (baseAt(mid)[1] < fy) lo = mid;
    else hi = mid;
  }
  const t = (lo + hi) / 2;
  const k = Math.floor((fx - baseAt(t)[0]) / shiftAt(t) + 2);
  return k >= 0 && k <= 2 ? k : -1;
}

/** The three bands as honeycomb cells, for a w x h pixel layer. */
function hexBands(w: number, h: number): [string, string, string] {
  // `xMidYMid slice`: cover the layer, centred.
  const s = Math.max(w / FIELD_W, h / FIELD_H);
  const ox = (w - FIELD_W * s) / 2;
  const oy = (h - FIELD_H * s) / 2;
  const out: string[][] = [[], [], []];
  for (let r = 0; 9 + HEX_ROW * (r - 1) < h; r++) {
    const cy = 9 + HEX_ROW * r;
    for (let cx = r % 2 ? 0 : 8; cx - 8 < w; cx += HEX_W) {
      const b = bandAt((cx - ox) / s, (cy - oy) / s);
      if (b >= 0) out[b].push(`M${cx} ${cy - 9}${HEX}`);
    }
  }
  return [out[0].join(""), out[1].join(""), out[2].join("")];
}
