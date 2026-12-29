// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HeroTilt } from "./HeroTilt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let reduced: boolean;
let frames: FrameRequestCallback[];
let clock: number;
let renders: number;

function Card() {
  renders++;
  return <div className="hero-tilt-card" />;
}

beforeEach(() => {
  reduced = false;
  frames = [];
  clock = 0;
  renders = 0;
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<div data-tilt-area><HeroTilt><Card /></HeroTilt></div>));
  // A 400x400 fan centred on (800, 200).
  stack().getBoundingClientRect = () => new DOMRect(600, 0, 400, 400);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const area = () => host.querySelector<HTMLElement>("[data-tilt-area]")!;
const stack = () => area().firstElementChild as HTMLElement;
const tilt = () => ["--tilt-x", "--tilt-y"].map((p) => Number(stack().style.getPropertyValue(p)));

function pointer(type: string, x = 0, y = 0, pointerType = "mouse") {
  const event = new MouseEvent(type, { clientX: x, clientY: y });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  area().dispatchEvent(event);
}

/** Run frames until the loop stops scheduling them; returns how many ran. */
function settle() {
  let ran = 0;
  while (frames.length && ran < 1000) {
    clock += 16;
    frames.shift()!(clock);
    ran++;
  }
  return ran;
}

describe("HeroTilt", () => {
  it("eases to the cursor, then stops asking for frames", () => {
    pointer("pointermove", 1000, 0);
    clock += 16;
    frames.shift()!(clock);
    expect(tilt()[0]).toBeGreaterThan(0);
    expect(tilt()[0]).toBeLessThan(0.2); // a step, not a jump

    expect(settle()).toBeLessThan(200);
    expect(tilt()).toEqual([0.8, -0.8]);
    expect(frames).toHaveLength(0);
  });

  it("holds at full tilt over the rest of the hero", () => {
    pointer("pointermove", 0, 200);
    settle();

    expect(tilt()).toEqual([-1, 0]);
  });

  it("settles back to rest when the pointer leaves", () => {
    pointer("pointermove", 1000, 0);
    settle();
    pointer("pointerleave");
    settle();

    expect(tilt()).toEqual([0, 0]);
  });

  it("runs one loop however many moves arrive, and never re-renders", () => {
    const before = renders;
    for (let x = 0; x < 50; x++) pointer("pointermove", x, 10);

    expect(frames).toHaveLength(1);
    settle();
    expect(renders).toBe(before);
  });

  it("ignores touch and reduced motion", () => {
    pointer("pointermove", 1000, 0, "touch");
    reduced = true;
    pointer("pointermove", 1000, 0);

    expect(frames).toHaveLength(0);
  });
});
