// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MoltenBackdrop } from "./MoltenBackdrop";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

// jsdom does no layout, so give the layer a size to lay the cells out in.
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1200 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 2400 });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<MoltenBackdrop />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
});

describe("MoltenBackdrop", () => {
  it("is decoration only: hidden from assistive tech, inert to the pointer, no text", () => {
    const layer = host.querySelector("[data-testid=molten-backdrop]")!;

    expect(layer.getAttribute("aria-hidden")).toBe("true");
    expect(layer.className).toContain("pointer-events-none");
    expect(layer.className).toContain("absolute");
    expect(layer.textContent).toBe("");
  });

  it("scrolls with the page: fills its positioned parent rather than the viewport", () => {
    const layer = host.querySelector("[data-testid=molten-backdrop]")!;

    expect(layer.className).not.toContain("fixed");
    expect(layer.className).toContain("inset-0");
  });

  it("draws three bands of whole honeycomb cells on the .molten-hex grid", () => {
    const drawings = host.querySelectorAll("svg");
    expect(drawings).toHaveLength(1);
    const svg = drawings[0];
    expect(svg.getAttribute("width")).toBe("1200");
    expect(svg.getAttribute("height")).toBe("2400");

    // Red, white and green, in that order, and nothing else.
    const paths = Array.from(svg.querySelectorAll("path"));
    expect(paths.map((p) => p.getAttribute("class"))).toEqual([
      "molten-red",
      "molten-white",
      "molten-green",
    ]);

    // Each band is nothing but cells, and each cell sits on the tile's grid:
    // rows 13.5px apart from y = 9, centres 16px apart, odd rows shifted 8px.
    const cell = /M(\d+(?:\.\d+)?) (\d+(?:\.\d+)?)l8 4\.5v9l-8 4\.5l-8-4\.5v-9z/g;
    for (const p of paths) {
      const d = p.getAttribute("d")!;
      const cells = [...d.matchAll(cell)];
      expect(cells.length).toBeGreaterThan(0);
      expect(cells.map((m) => m[0]).join("")).toBe(d);
      for (const [, x, top] of cells) {
        // A cell starts at its top vertex, 9 above its centre (9 + 13.5r).
        const row = Number(top) / 13.5;
        expect(Number.isInteger(row)).toBe(true);
        expect((Number(x) - (row % 2 ? 0 : 8)) % 16).toBe(0);
      }
    }
  });
});
