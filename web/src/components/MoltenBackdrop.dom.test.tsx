// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MoltenBackdrop } from "./MoltenBackdrop";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<MoltenBackdrop />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("MoltenBackdrop", () => {
  it("is decoration only: hidden from assistive tech, inert to the pointer, no text", () => {
    const layer = host.querySelector("[data-testid=molten-backdrop]")!;

    expect(layer.getAttribute("aria-hidden")).toBe("true");
    expect(layer.className).toContain("pointer-events-none");
    expect(layer.className).toContain("absolute");
    // No visible text; the hex intro's inline script is code, not content.
    const visible = layer.cloneNode(true) as Element;
    visible.querySelectorAll("script").forEach((s) => s.remove());
    expect(visible.textContent).toBe("");
  });

  it("scrolls with the page: fills its positioned parent rather than the viewport", () => {
    const layer = host.querySelector("[data-testid=molten-backdrop]")!;

    expect(layer.className).not.toContain("fixed");
    expect(layer.className).toContain("inset-0");
  });

  it("is one continuous drawing of three bands, cropped to the page and never stretched", () => {
    const drawings = host.querySelectorAll("svg");

    // One sweep for the whole page: no tiles, so no junctions.
    expect(drawings).toHaveLength(1);
    const svg = drawings[0];
    expect(svg.getAttribute("preserveAspectRatio")).toBe("xMidYMid slice");
    expect(svg.getAttribute("class")).toContain("h-full");

    // Red, white and green, nested in that order, and nothing else.
    const paths = Array.from(svg.querySelectorAll("path"));
    expect(paths.map((p) => p.getAttribute("class"))).toEqual([
      "molten-red",
      "molten-white",
      "molten-green",
    ]);

    // Each band runs the full height of the field, and the bands share their
    // seams exactly: the white's left edge is the red's right edge reversed.
    const [, , , height] = svg.getAttribute("viewBox")!.split(" ").map(Number);
    const d = paths.map((p) => p.getAttribute("d")!);
    for (const path of d) {
      expect(path).toMatch(/^M\S+ 0 C/);
      expect(path).toContain(` ${height} L`);
    }
    const leftEdge = (path: string) => path.split(" L")[0].slice(1);
    const rightEdge = (path: string) => path.split(" L")[1].replace(/ Z$/, "");
    const reversed = (cubic: string) => {
      const n = cubic.replace("C", "").split(" ");
      return `${n[6]} ${n[7]} C${n[4]} ${n[5]} ${n[2]} ${n[3]} ${n[0]} ${n[1]}`;
    };
    expect(reversed(rightEdge(d[0]))).toBe(leftEdge(d[1]));
    expect(reversed(rightEdge(d[1]))).toBe(leftEdge(d[2]));
  });
});
