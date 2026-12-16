// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HexIntro } from "./HexIntro";
import { HEX_INTRO_KEY, SCRIPT } from "./hexIntroScript";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no 2D context; say so quietly, as a browser without canvas would.
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  document.documentElement.className = "";
  sessionStorage.clear();
});

describe("HexIntro", () => {
  it("inlines a script that parses on its own (no references outside hexIntro)", () => {
    expect(() => new Function(SCRIPT)).not.toThrow();
  });

  it("still runs when React renders it on the client, where the inline script is inert", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<div><HexIntro /></div>));

    const canvas = host.querySelector<HTMLCanvasElement>("canvas.hex-intro")!;
    // It ran (with no 2D context it ends at once): the visit is
    // marked and the cover is gone.
    expect(canvas.dataset.hexIntro).toBe("1");
    expect(sessionStorage.getItem(HEX_INTRO_KEY)).toBe("1");
    expect(document.documentElement.classList.contains("hex-intro-seen")).toBe(true);
    expect(canvas.style.display).toBe("none");
    act(() => root.unmount());
  });
});
