// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HeroClipCard } from "./HeroClipCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let reduced = false;
const play = vi.fn(() => Promise.resolve());
const pause = vi.fn();

const pointer = (el: Element, type: string, pointerType = "mouse") =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: type === "pointerover" || type === "pointerout" });
    Object.defineProperty(e, "pointerType", { value: pointerType });
    el.dispatchEvent(e);
  });
const area = () => host.querySelector("[data-tilt-area]")!;
const card = () => area().firstElementChild!;
const video = () => host.querySelector("video");
// React derives pointerenter/leave from pointerover/out.
const enter = (pointerType?: string) => pointer(card(), "pointerover", pointerType);
const leave = () => pointer(card(), "pointerout");

beforeEach(() => {
  vi.useFakeTimers();
  reduced = false;
  play.mockClear();
  pause.mockClear();
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(
    <div data-tilt-area>
      <HeroClipCard
        action="spike" confidence={94} time="14:23" duration="0:06" thumbFrom="from-red-950"
        thumbSrc="/landing/hero-spike.jpg" loopSrc="/landing/loop.mp4" dotClass="" confClass=""
      />
    </div>,
  ));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("HeroClipCard", () => {
  it("requests no video until the pointer enters the hero, and then does not play it", () => {
    expect(video()).toBeNull();
    pointer(area(), "pointerenter");
    expect(video()).not.toBeNull();
    expect(play).not.toHaveBeenCalled();
  });

  it("plays under the mouse and stops shortly after it leaves", () => {
    enter();
    expect(play).toHaveBeenCalledTimes(1);
    pause.mockClear();
    leave();
    expect(pause).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); });
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it("keeps playing when the tilting edge only slips out from under the pointer", () => {
    enter();
    pause.mockClear();
    leave();
    act(() => { vi.advanceTimersByTime(50); });
    enter();
    act(() => { vi.advanceTimersByTime(500); });
    expect(pause).not.toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("does not start by itself for touch or reduced motion", () => {
    enter("touch");
    reduced = true;
    pointer(area(), "pointerenter");
    enter();
    expect(video()).toBeNull();
  });

  it("puts nothing focusable inside the aria-hidden fan", () => {
    enter();
    expect(host.querySelector("button, a, [tabindex='0']")).toBeNull();
  });
});
