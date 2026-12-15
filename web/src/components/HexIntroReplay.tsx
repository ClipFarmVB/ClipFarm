"use client";

import { useEffect } from "react";

import { HEX_INTRO_KEY, hexIntro } from "./hexIntroScript";

/** Runs the intro when the inline script could not: when React rendered the
 *  canvas on the client, after a client-side navigation. On a full page load
 *  the script has already run on the canvas by hydration, and hexIntro is a
 *  no-op the second time. */
export function HexIntroReplay() {
  useEffect(() => {
    hexIntro(document.querySelector<HTMLCanvasElement>("canvas.hex-intro"), HEX_INTRO_KEY);
  }, []);
  return null;
}
