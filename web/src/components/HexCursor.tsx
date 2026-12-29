"use client";

import { useEffect, useRef } from "react";

import { HEX_SIDE, HEX_W, HexField, type Rect } from "./hexField";

// The backdrop's honeycomb answering the pointer: cells near it light up in the
// brand teal and fade, and a click sends one ripple out through them. Mounted
// as a child of MoltenBackdrop, on the home page only.
//
// - The canvas is one viewport tall, not one page, and lives inside the layer,
//   so scrolling moves it and the texture together and a lit cell cannot slip
//   off its cell. It is re-placed as the page scrolls, in the same frame as it
//   is redrawn.
// - The layer sits behind the content and takes no pointer events, so this
//   listens on the window and converts.
// - Nothing runs at rest. Input starts the loop, and it stops when the last
//   cell has faded or the tab is hidden. React renders this once.
// - Text comes first: cells touching a line of text stay dark (hexField).
// - It waits for the load-in (HexIntro) to finish.

/** A mouse or trackpad, and no request for less motion. */
export const HEX_CURSOR_QUERY =
  "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";

/** The canvas moves down the page in steps of 8 rows. Four tiles, so that a
 *  step is a whole number of device pixels at 125%, 150% and 175% scaling. */
const STEP = 108;
/** Cells are drawn a little small, leaving the texture's own lines between. */
const INSET = 0.92;
/** Cells are stamped from ready-made tiles, one for each of this many steps of
 *  brightness and quarter-pixel offsets each way. Filling them as paths every
 *  frame dropped frames on a high-DPI screen; copying tiles does not. */
const LEVELS = 24;
const PHASES = 4;
/** How long a reading of where the text is stays good. */
const TEXT_MS = 1000;

export function HexCursor() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const layer = canvas?.parentElement;
    if (!canvas || !layer || !window.matchMedia) return;

    const query = window.matchMedia(HEX_CURSOR_QUERY);
    let stop: (() => void) | undefined;
    const sync = () => {
      stop?.();
      stop = query.matches ? start(canvas, layer) : undefined;
    };
    sync();
    query.addEventListener("change", sync);
    return () => {
      query.removeEventListener("change", sync);
      stop?.();
    };
  }, []);

  return <canvas ref={ref} className="hex-cursor absolute left-0 top-0 hidden" />;
}

/** Attaches the effect; returns what detaches it. */
function start(canvas: HTMLCanvasElement, layer: HTMLElement): (() => void) | undefined {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const html = document.documentElement;
  const field = new HexField();
  let frameId = 0;
  let pointer: { x: number; y: number } | null = null;
  let click: { x: number; y: number } | null = null;
  let textAt = -Infinity;
  let theme: Theme = { page: "", brand: "", lit: 0 };
  let tiles: Tiles | null = null;

  const readTheme = () => {
    const style = getComputedStyle(canvas);
    const next = {
      page: style.getPropertyValue("--cf-bg"),
      brand: style.getPropertyValue("--cf-brand"),
      lit: Number(style.getPropertyValue("--hex-lit")) || 0,
    };
    if (next.page === theme.page && next.brand === theme.brand && next.lit === theme.lit) return;
    theme = next;
    tiles = null;
  };

  const frame = (now: number) => {
    frameId = 0;
    // Every read comes before the first write, so this never forces a layout.
    const box = layer.getBoundingClientRect();
    if (now - textAt > TEXT_MS) {
      field.setText(textIn(layer, box));
      textAt = now;
    }
    if (pointer) field.moveTo(pointer.x - box.left, pointer.y - box.top, now);
    if (click) field.hit(click.x - box.left, click.y - box.top, now);
    click = null;

    const dpr = window.devicePixelRatio || 1;
    const top = Math.max(0, Math.floor(-box.top / STEP) * STEP);
    const width = Math.ceil(box.width * dpr);
    const height = Math.ceil((window.innerHeight + STEP) * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${width / dpr}px`;
      canvas.style.height = `${height / dpr}px`;
    }
    canvas.style.transform = `translateY(${top}px)`;

    if (tiles?.dpr !== dpr) tiles = drawTiles(theme, dpr);
    const { image, size } = tiles;
    ctx.clearRect(0, 0, width, height);
    field.step(now, (x, y, level) => {
      // The tile's corner in device pixels, as a whole pixel and a phase.
      const px = Math.round((x * dpr - size / 2) * PHASES);
      const py = Math.round(((y - top) * dpr - size / 2) * PHASES);
      const left = Math.floor(px / PHASES);
      const up = Math.floor(py / PHASES);
      if (up <= -size || up >= height) return;
      const column = (Math.ceil(level * LEVELS) - 1) * PHASES + (px - left * PHASES);
      ctx.drawImage(image, column * size, (py - up * PHASES) * size, size, size, left, up, size, size);
    });

    canvas.style.display = field.active ? "block" : "none";
    if (field.active) frameId = requestAnimationFrame(frame);
  };

  const wake = () => {
    if (frameId || document.hidden || !html.classList.contains("hex-intro-seen")) return;
    readTheme();
    frameId = requestAnimationFrame(frame);
  };
  const halt = () => {
    cancelAnimationFrame(frameId);
    frameId = 0;
    click = null;
    field.reset();
    canvas.style.display = "none";
  };

  // A finger on a touchscreen laptop is not a cursor.
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    pointer = { x: e.clientX, y: e.clientY };
    wake();
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "touch" || e.button !== 0) return;
    const box = layer.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right) return; // the sidebar
    pointer = click = { x: e.clientX, y: e.clientY };
    wake();
  };
  const onLeave = () => {
    pointer = null;
    field.lift();
  };
  const onScroll = () => {
    if (pointer) wake();
  };
  const onVisibility = () => {
    if (document.hidden) halt();
  };
  // The theme can change with cells still lit.
  const themeChange = new MutationObserver(() => {
    if (frameId) readTheme();
  });

  const passive = { passive: true };
  window.addEventListener("pointermove", onMove, passive);
  window.addEventListener("pointerdown", onDown, passive);
  window.addEventListener("scroll", onScroll, passive);
  html.addEventListener("pointerleave", onLeave);
  document.addEventListener("visibilitychange", onVisibility);
  themeChange.observe(html, { attributeFilter: ["class"] });
  return () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerdown", onDown);
    window.removeEventListener("scroll", onScroll);
    html.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("visibilitychange", onVisibility);
    themeChange.disconnect();
    halt();
  };
}

interface Theme {
  page: string;
  brand: string;
  /** How much brand a cell takes at full brightness. */
  lit: number;
}

interface Tiles {
  image: HTMLCanvasElement;
  /** A tile's side in device pixels, and the scaling it was drawn for. */
  size: number;
  dpr: number;
}

/** Every tile a cell can need: brightness by offset across, offset down. */
function drawTiles({ page, brand, lit }: Theme, dpr: number): Tiles {
  const image = document.createElement("canvas");
  // An even number, with room for the offset and the antialiased edge.
  const size = 2 * Math.ceil(HEX_SIDE * dpr + 1);
  image.width = size * LEVELS * PHASES;
  image.height = size * PHASES;
  const ctx = image.getContext("2d");
  const w = (HEX_W / 2) * INSET * dpr;
  const s = HEX_SIDE * INSET * dpr;
  for (let column = 0; ctx && column < LEVELS * PHASES; column++) {
    const level = (Math.floor(column / PHASES) + 1) / LEVELS;
    for (let row = 0; row < PHASES; row++) {
      const x = column * size + size / 2 + (column % PHASES) / PHASES;
      const y = row * size + size / 2 + row / PHASES;
      ctx.beginPath();
      ctx.moveTo(x, y - s);
      ctx.lineTo(x + w, y - s / 2);
      ctx.lineTo(x + w, y + s / 2);
      ctx.lineTo(x, y + s);
      ctx.lineTo(x - w, y + s / 2);
      ctx.lineTo(x - w, y - s / 2);
      ctx.closePath();
      // The page colour first, coming up faster than the brand over it: teal
      // straight onto the red band makes grey, so the cell clears the band away.
      ctx.fillStyle = page;
      ctx.globalAlpha = 1 - (1 - level) ** 2;
      ctx.fill();
      ctx.fillStyle = brand;
      ctx.globalAlpha = lit * level;
      ctx.fill();
    }
  }
  return { image, size, dpr };
}

/** Every line of text on the page around the layer, in the layer's coordinates.
 *  The ticker never holds still, so its whole strip counts as one line. */
function textIn(layer: HTMLElement, box: DOMRect): Rect[] {
  const page = layer.parentElement;
  if (!page) return [];
  const rects: Rect[] = [];
  const add = (r: DOMRect) => {
    if (!r.width || !r.height) return;
    rects.push({
      left: r.left - box.left,
      top: r.top - box.top,
      right: r.right - box.left,
      bottom: r.bottom - box.top,
    });
  };
  page.querySelectorAll(".ticker").forEach((t) => {
    if (t.parentElement) add(t.parentElement.getBoundingClientRect());
  });
  const range = document.createRange();
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.nodeValue?.trim() || node.parentElement?.closest(".ticker")) continue;
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) add(r);
  }
  return rects;
}
