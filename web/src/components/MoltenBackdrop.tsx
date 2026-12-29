import type { ReactNode } from "react";

import { HexIntro } from "@/components/HexIntro";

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
//
// The paths are hand-drawn Béziers, not traced from any ball. No marks or
// text: the ball's artwork is Molten's trade dress and this only evokes it.
//
// The layer scrolls with the page. It is `absolute inset-0` inside the root
// layout's `<main>`, which is `relative` and `min-h-screen`, so the layer is
// exactly as tall as the document. From `lg` the sidebar is a permanent 220px
// column and `<main>` starts past it, so the layer does too. Nothing in the
// drawing animates; `children` go between the honeycomb and the load-in's
// cover, which is where the home page puts HexCursor. Mount it as a direct
// child of the page, outside any `.fade-up` root, so the only positioned
// ancestor is `<main>`.

export function MoltenBackdrop({ children }: { children?: ReactNode }) {
  return (
    <div
      aria-hidden
      data-testid="molten-backdrop"
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
    >
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox={`0 0 ${FIELD_W} ${FIELD_H}`}
        preserveAspectRatio="xMidYMid slice"
        fill="none"
      >
        <path className="molten-red" d={band(0)} />
        <path className="molten-white" d={band(1)} />
        <path className="molten-green" d={band(2)} />
      </svg>
      <div className="molten-hex absolute inset-0" />
      {children}
      <HexIntro />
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

/** Edge i of 0..3 as the four points of its cubic. */
function edge(i: number): [number, number][] {
  const centred = i - 1.5;
  return BASE.map(([x, y], k) => {
    const shift = k === 0 || k === 3 ? END_SHIFT : MID_SHIFT;
    return [x + centred * shift, y];
  });
}

/** The band between edges i and i + 1: down edge i, up edge i + 1. */
function band(i: number): string {
  const [a0, a1, a2, a3] = edge(i);
  const [b0, b1, b2, b3] = edge(i + 1);
  const p = ([x, y]: [number, number]) => `${x} ${y}`;
  return `M${p(a0)} C${p(a1)} ${p(a2)} ${p(a3)} L${p(b3)} C${p(b2)} ${p(b1)} ${p(b0)} Z`;
}
