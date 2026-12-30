"use client";

import { useEffect, useRef } from "react";

import { HEX_SIDE, HEX_W, HexField, TUNING, type Rect } from "./hexField";

// The backdrop's honeycomb answering the pointer: cells near it rise as tiles
// of the backdrop itself, stay up while it rests on them and sink once it moves
// on. A click on the backdrop sends one wave out through them. Mounted as a
// child of MoltenBackdrop, on the home page only.
//
// - A raised tile keeps the colour of the page and band it stands on, moves up,
//   and shows the two walls and the shadow that lift gives it.
// - The canvas is one viewport tall, not one page, and lives inside the layer,
//   so scrolling moves it and the texture together and a tile cannot slip off
//   its cell. It is re-placed as the page scrolls, in the same frame as it is
//   redrawn.
// - The layer sits behind the content and takes no pointer events, so this
//   listens on the window and converts.
// - Nothing runs at rest. Input starts the loop, and it stops when the last
//   cell has arrived or the tab is hidden. React renders this once.
// - Text comes first: cells touching a line of text stay flat (hexField).
// - It waits for the load-in (HexIntro) to finish.

/** A mouse or trackpad, and no request for less motion. */
export const HEX_CURSOR_QUERY =
  "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";

/** The canvas moves down the page in steps of 8 rows. Four tiles, so that a
 *  step is a whole number of device pixels at 125%, 150% and 175% scaling. */
const STEP = 108;
/** How long a reading of where the text is stays good. */
const TEXT_MS = 1000;
/** What a press must miss to count as a press on the backdrop. */
const CONTROLS = "a, button, input, select, textarea, label, video";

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
  const bands = Array.from(layer.querySelectorAll<SVGPathElement>("svg path"));
  /** Each cell's own colour, by key: finding it means asking the SVG. */
  const faces = new Map<number, RGB>();
  let frameId = 0;
  let pointer: { x: number; y: number } | null = null;
  let click: { x: number; y: number } | null = null;
  let textAt = -Infinity;
  let theme: Theme | null = null;
  let tiles: TileSheet | null = null;

  const readTheme = () => {
    theme = {
      dark: html.classList.contains("dark"),
      page: parseColour(getComputedStyle(document.body).backgroundColor).rgb,
      bands: bands.map((band) => parseColour(getComputedStyle(band).fill)),
    };
  };
  // The layer's size and the theme both change what colour a cell stands on.
  const forget = () => {
    theme = null;
    tiles = null;
    faces.clear();
    textAt = -Infinity;
  };

  const frame = (now: number) => {
    frameId = 0;
    if (!theme) readTheme();
    const { page, bands: fills, dark } = theme!;
    // Every read comes before the first write, so this never forces a layout.
    const box = layer.getBoundingClientRect();
    if (now - textAt > TEXT_MS) {
      field.setText(textIn(layer, box));
      textAt = now;
    }
    if (pointer) field.moveTo(pointer.x - box.left, pointer.y - box.top);
    if (click) field.hit(click.x - box.left, click.y - box.top, now);
    click = null;

    const cells = field.step(now);
    let toField: DOMMatrix | null | undefined;
    const faceOf = (key: number, x: number, y: number): RGB => {
      let face = faces.get(key);
      if (face) return face;
      if (toField === undefined) {
        const matrix = bands[0]?.getScreenCTM?.();
        toField = matrix ? DOMMatrix.fromMatrix(matrix).inverse().translate(box.left, box.top) : null;
      }
      face = page;
      if (toField) {
        const at = new DOMPoint(x, y).matrixTransform(toField);
        bands.forEach((band, i) => {
          if (band.isPointInFill(at)) face = mix(face!, fills[i].rgb, fills[i].alpha);
        });
      }
      faces.set(key, face);
      return face;
    };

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

    if (tiles?.dpr !== dpr) tiles = new TileSheet(dpr, dark);
    ctx.clearRect(0, 0, width, height);
    // Back to front, so each tile covers what stands behind it.
    for (const c of cells) {
      tiles.draw(ctx, c.x, c.y - top, c.level, faceOf(c.key, c.x, c.y));
    }

    canvas.style.display = cells.length ? "block" : "none";
    if (field.active) frameId = requestAnimationFrame(frame);
    else field.sleep();
  };

  const wake = () => {
    if (frameId || document.hidden || !html.classList.contains("hex-intro-seen")) return;
    frameId = requestAnimationFrame(frame);
  };
  const halt = () => {
    cancelAnimationFrame(frameId);
    frameId = 0;
    pointer = click = null;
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
    // Pressing a control is not pressing the floor under it.
    if (e.target instanceof Element && e.target.closest(CONTROLS)) return;
    const box = layer.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right) return; // the sidebar
    pointer = click = { x: e.clientX, y: e.clientY };
    wake();
  };
  const onLeave = () => {
    pointer = null;
    field.leave();
    wake();
  };
  const onScroll = () => {
    if (pointer) wake();
  };
  const onVisibility = () => {
    if (document.hidden) halt();
  };
  // Either can change with cells standing. What they look like has to follow.
  const onChange = () => {
    forget();
    if (canvas.style.display === "block") wake();
  };
  const themeChange = new MutationObserver(onChange);
  const sizeChange = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onChange);

  const passive = { passive: true };
  window.addEventListener("pointermove", onMove, passive);
  window.addEventListener("pointerdown", onDown, passive);
  window.addEventListener("scroll", onScroll, passive);
  html.addEventListener("pointerleave", onLeave);
  document.addEventListener("visibilitychange", onVisibility);
  themeChange.observe(html, { attributeFilter: ["class"] });
  sizeChange?.observe(layer);
  return () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerdown", onDown);
    window.removeEventListener("scroll", onScroll);
    html.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("visibilitychange", onVisibility);
    themeChange.disconnect();
    sizeChange?.disconnect();
    halt();
  };
}

type RGB = readonly [number, number, number];

interface Theme {
  dark: boolean;
  page: RGB;
  bands: { rgb: RGB; alpha: number }[];
}

/** Reads the `rgb()` or `rgba()` a computed style gives. */
function parseColour(value: string): { rgb: RGB; alpha: number } {
  const [r = 0, g = 0, b = 0, alpha = 1] = (value.match(/[\d.]+/g) ?? []).map(Number);
  return { rgb: [r, g, b], alpha };
}
const mix = (a: RGB, b: RGB, k: number): RGB =>
  [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const css = (c: RGB) => `rgb(${c.map(Math.round).join(" ")})`;

/** Half-pixel steps of height, and quarter-pixel offsets each way. */
const LEVELS = TUNING.height * 2;
const PHASES = 4;
const SHEET = 2048;
/** The shadow falls down and to the right by up to this much. */
const SHADOW = { x: 3, y: 6 };

/** Raised tiles, each drawn once per colour, height and pixel offset and then
 *  copied. Drawing them as paths every frame took half of it (CF-73). */
class TileSheet {
  private sheet = document.createElement("canvas");
  private ctx: CanvasRenderingContext2D | null;
  private slots = new Map<string, number>();
  /** A slot in device pixels, and where the flat cell's centre sits in it. */
  private w: number;
  private h: number;
  private cx: number;
  private cy: number;
  private across: number;
  private room: number;

  constructor(readonly dpr: number, private dark: boolean) {
    this.sheet.width = this.sheet.height = SHEET;
    this.ctx = this.sheet.getContext("2d");
    this.cx = Math.ceil((HEX_W / 2 + 1) * dpr) + 1;
    this.cy = Math.ceil((HEX_SIDE + TUNING.height + 1) * dpr) + 1;
    this.w = this.cx + Math.ceil((HEX_W / 2 + SHADOW.x + 1) * dpr) + 1;
    this.h = this.cy + Math.ceil((HEX_SIDE + SHADOW.y + 1) * dpr) + 1;
    this.across = Math.floor(SHEET / this.w);
    this.room = this.across * Math.floor(SHEET / this.h);
  }

  /** Draws the cell centred on (x, y), in CSS pixels from the canvas's top. */
  draw(to: CanvasRenderingContext2D, x: number, y: number, level: number, face: RGB) {
    const step = Math.round(level * LEVELS);
    if (step < 1) return;
    const px = Math.round(x * this.dpr * PHASES);
    const py = Math.round(y * this.dpr * PHASES);
    const left = Math.floor(px / PHASES) - this.cx;
    const top = Math.floor(py / PHASES) - this.cy;
    if (top + this.h <= 0 || top >= to.canvas.height) return;
    const fx = px & (PHASES - 1);
    const fy = py & (PHASES - 1);
    const key = `${css(face)}/${step}/${fx}/${fy}`;
    let slot = this.slots.get(key);
    if (slot === undefined) {
      if (this.slots.size >= this.room) {
        this.slots.clear();
        this.ctx?.clearRect(0, 0, SHEET, SHEET);
      }
      slot = this.slots.size;
      this.slots.set(key, slot);
      this.paint(slot, step / LEVELS, fx / PHASES, fy / PHASES, face);
    }
    const sx = (slot % this.across) * this.w;
    const sy = Math.floor(slot / this.across) * this.h;
    to.drawImage(this.sheet, sx, sy, this.w, this.h, left, top, this.w, this.h);
  }

  private paint(slot: number, level: number, fx: number, fy: number, face: RGB) {
    const { ctx, dpr, dark } = this;
    if (!ctx) return;
    const half = HEX_W / 2;
    const side = HEX_SIDE;
    const up = TUNING.height * level;
    // Near-black has no room to go darker, so there the light does the work;
    // cream has little room to go lighter, so there the shade does. Both are
    // at full strength well before full height: a low tile is still a tile.
    const k = Math.min(1, level * 1.6);
    const light: RGB = [255, 255, 255];
    const shade: RGB = dark ? [0, 0, 0] : [70, 56, 30];
    const top = mix(face, light, (dark ? 0.1 : 0.55) * k);

    ctx.setTransform(
      dpr, 0, 0, dpr,
      (slot % this.across) * this.w + this.cx + fx,
      Math.floor(slot / this.across) * this.h + this.cy + fy,
    );
    const shape = (fill: string, ...points: [number, number][]) => {
      ctx.beginPath();
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };
    const hexagon = (x: number, y: number): [number, number][] => [
      [x, y - side], [x + half, y - side / 2], [x + half, y + side / 2],
      [x, y + side], [x - half, y + side / 2], [x - half, y - side / 2],
    ];
    const wall = (edge: number): [number, number][] => [
      [edge, side / 2 - up], [0, side - up], [0, side], [edge, side / 2],
    ];

    ctx.globalAlpha = (dark ? 0.3 : 0.1) * level;
    shape(css(shade), ...hexagon(SHADOW.x * level, SHADOW.y * level));
    ctx.globalAlpha = 1;
    // Lit from the upper left, so the right wall is the dark one.
    shape(css(mix(face, dark ? light : shade, (dark ? 0.02 : 0.2) * k)), ...wall(-half));
    shape(css(mix(face, shade, (dark ? 0.65 : 0.36) * k)), ...wall(half));
    shape(css(top), ...hexagon(0, -up));
    ctx.lineWidth = 0.75;
    ctx.strokeStyle = css(mix(top, dark ? light : shade, (dark ? 0.2 : 0.16) * k));
    ctx.stroke();
  }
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
