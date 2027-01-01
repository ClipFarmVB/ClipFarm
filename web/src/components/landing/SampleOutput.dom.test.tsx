// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockClip } from "./MockClipCard";
import { SampleOutput } from "./SampleOutput";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const clip = (action: string, loopSrc?: string): MockClip => ({
  action, loopSrc, confidence: 90, time: "01:00", duration: "0:05",
  thumbFrom: "from-red-950", thumbSrc: "/landing/sample-spike.jpg",
  dotClass: "bg-red-400", confClass: "text-emerald-500",
});
const CLIPS = [clip("spike", "/a.mp4"), clip("block", "/b.mp4"), clip("dig")];

class FakeObserver {
  static all: FakeObserver[] = [];
  targets: Element[] = [];
  constructor(readonly run: IntersectionObserverCallback) { FakeObserver.all.push(this); }
  observe(el: Element) { this.targets.push(el); }
  disconnect() { this.targets = []; }
}

let host: HTMLDivElement;
let root: Root;
let media: { reduced: boolean; touch: boolean };

beforeEach(() => {
  vi.useFakeTimers();
  media = { reduced: false, touch: false };
  FakeObserver.all = [];
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("reduced-motion") ? media.reduced : media.touch,
  }));
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue(undefined);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const render = () => act(() => root.render(<SampleOutput clips={CLIPS} label="Example clips" />));
const button = (action: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label$="the ${action} example"]`)!;
const isPlaying = (action: string) => button(action).getAttribute("aria-label")!.startsWith("Stop");
const video = (action: string) => button(action).parentElement!.querySelector("video");

function pointer(type: "pointerover" | "pointerout", action: string, pointerType = "mouse") {
  // React builds enter and leave out of over and out.
  const event = new MouseEvent(type, { bubbles: true, relatedTarget: document.body });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  act(() => { button(action).dispatchEvent(event); });
}
const fire = (el: Element, event: Event) => act(() => { el.dispatchEvent(event); });
const click = (action: string) => act(() => button(action).click());

/** Report how much of these elements shows, to whichever observers watch them. */
function show(ratio: number, ...els: Element[]) {
  act(() => {
    for (const o of FakeObserver.all) {
      const entries = els.filter((el) => o.targets.includes(el)).map(
        (target) => ({ target, isIntersecting: ratio > 0, intersectionRatio: ratio }),
      );
      if (entries.length) o.run(entries as never, o as never);
    }
  });
}
const cards = () => [button("spike").parentElement!, button("block").parentElement!];

describe("SampleOutput loops", () => {
  it("requests no video on load", () => {
    render();
    act(() => { vi.runAllTimers(); });

    expect(host.querySelector("video")).toBeNull();
  });

  it("fetches the loops once the grid is near, and leaves a card without one a still", () => {
    render();
    show(0.1, host.querySelector(".grid")!);
    act(() => { vi.runAllTimers(); });

    expect(host.querySelectorAll("video")).toHaveLength(2);
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    expect(host.querySelectorAll("button")).toHaveLength(2);
  });

  it("plays one card at a time on hover, muted, keeping the still until it moves", () => {
    render();
    pointer("pointerover", "spike");
    const spike = video("spike")!;
    expect(isPlaying("spike")).toBe(true);
    expect(spike.muted).toBe(true);
    expect(spike.loop).toBe(true);
    expect(spike.className).toContain("opacity-0");
    fire(spike, new Event("playing"));
    expect(spike.className).toContain("opacity-100");

    pointer("pointerout", "spike");
    pointer("pointerover", "block");
    expect([isPlaying("spike"), isPlaying("block")]).toEqual([false, true]);
    expect(spike.className).toContain("opacity-0");
  });

  it("can be stopped and restarted from the keyboard", () => {
    render();
    vi.spyOn(button("spike"), "matches").mockReturnValue(true); // :focus-visible
    act(() => button("spike").focus());
    expect(isPlaying("spike")).toBe(true);

    fire(button("spike"), new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(isPlaying("spike")).toBe(false);
    click("spike"); // what Enter and Space do to a button
    expect(isPlaying("spike")).toBe(true);
    click("spike");
    expect(isPlaying("spike")).toBe(false);

    click("spike");
    act(() => button("spike").blur());
    expect(isPlaying("spike")).toBe(false);
  });

  it("goes back to the still when the browser refuses to play", async () => {
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValue(
      new DOMException("no", "NotAllowedError"),
    );
    render();
    pointer("pointerover", "spike");
    await act(async () => {});

    expect(isPlaying("spike")).toBe(false);
  });

  it("starts nothing by itself with reduced motion, but still plays when pressed", () => {
    media = { reduced: true, touch: true };
    render();
    show(1, host.querySelector(".grid")!, ...cards());
    act(() => { vi.runAllTimers(); });
    pointer("pointerover", "spike");
    expect(host.querySelector("video")).toBeNull();

    click("spike");
    expect(isPlaying("spike")).toBe(true);
  });

  describe("on a touch screen", () => {
    beforeEach(() => { media.touch = true; });

    it("gives each card in view one turn, then rests", () => {
      render();
      show(1, ...cards());
      expect([isPlaying("spike"), isPlaying("block")]).toEqual([true, false]);
      expect(video("spike")!.loop).toBe(false);

      fire(video("spike")!, new Event("ended"));
      expect([isPlaying("spike"), isPlaying("block")]).toEqual([false, true]);
      fire(video("block")!, new Event("ended"));
      show(1, ...cards());
      expect([isPlaying("spike"), isPlaying("block")]).toEqual([false, false]);
    });

    it("ends the turns when a card is tapped", () => {
      render();
      show(1, ...cards());
      pointer("pointerover", "spike", "touch");
      click("spike");
      show(1, ...cards());

      expect([isPlaying("spike"), isPlaying("block")]).toEqual([false, false]);
    });

    it("stops a card that scrolls away", () => {
      render();
      show(1, cards()[0]);
      show(0, cards()[0]);

      expect(isPlaying("spike")).toBe(false);
    });
  });
});
