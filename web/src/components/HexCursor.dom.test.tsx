// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HEX_CURSOR_QUERY, HexCursor } from "./HexCursor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let frames: Map<number, FrameRequestCallback>;
let media: { matches: boolean; change: () => void };
let hidden: boolean;

/** Runs the frames that are due, as the browser would at time `now`. */
function tick(now: number) {
  const due = [...frames.values()];
  frames.clear();
  due.forEach((f) => f(now));
}
function send(type: string, init: PointerEventInit & { pointerType?: string } = {}) {
  const e = new MouseEvent(type, { clientX: 100, clientY: 100, bubbles: true, ...init });
  Object.assign(e, { pointerType: init.pointerType ?? "mouse" });
  window.dispatchEvent(e);
}
function mount(matches: boolean) {
  media = { matches, change: () => {} };
  vi.stubGlobal("matchMedia", (q: string) => {
    expect(q).toBe(HEX_CURSOR_QUERY);
    return {
      get matches() { return media.matches; },
      addEventListener: (_: string, f: () => void) => { media.change = f; },
      removeEventListener: () => {},
    };
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<div><HexCursor /></div>));
}

beforeEach(() => {
  frames = new Map();
  hidden = false;
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { frames.set(++id, f); return id; });
  vi.stubGlobal("cancelAnimationFrame", (n: number) => frames.delete(n));
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    clearRect() {}, drawImage() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {},
  } as unknown as null);
  document.documentElement.className = "hex-intro-seen";
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  document.documentElement.className = "";
});

describe("HexCursor", () => {
  it("does nothing on touch-only devices or with reduced motion", () => {
    expect(HEX_CURSOR_QUERY).toBe(
      "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
    );
    mount(false);
    send("pointermove");
    send("pointerdown");
    window.dispatchEvent(new Event("scroll"));
    expect(frames.size).toBe(0);
  });

  it("follows the preference when it changes", () => {
    mount(true);
    send("pointermove");
    expect(frames.size).toBe(1);
    media.matches = false;
    media.change();
    expect(frames.size).toBe(0);
    send("pointermove");
    expect(frames.size).toBe(0);
  });

  it("ignores a finger on a device that also has a mouse", () => {
    mount(true);
    send("pointermove", { pointerType: "touch" });
    send("pointerdown", { pointerType: "touch" });
    expect(frames.size).toBe(0);
  });

  it("runs only until the last cell has faded", () => {
    mount(true);
    expect(frames.size).toBe(0);
    send("pointermove");
    tick(1000);
    expect(frames.size).toBe(1);
    tick(3000);
    expect(frames.size).toBe(0);
    expect(document.querySelector("canvas")!.style.display).toBe("none");
  });

  it("stops when the tab is hidden", () => {
    mount(true);
    send("pointermove");
    tick(1000);
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(frames.size).toBe(0);
  });

  it("waits for the load-in to finish", () => {
    document.documentElement.className = "";
    mount(true);
    send("pointermove");
    expect(frames.size).toBe(0);
    document.documentElement.className = "hex-intro-seen";
    send("pointermove");
    expect(frames.size).toBe(1);
  });
});
