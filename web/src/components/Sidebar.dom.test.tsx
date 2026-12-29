// @vitest-environment jsdom
//
// The signed-in sidebar (CF-73): what it highlights, that its recent games come
// from the cache and never from a request, and the account menu's keyboard.
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Game } from "@/lib/api";

let pathname = "/games";
let isDesktop = true;
const signOut = vi.fn();
const clearMe = vi.fn();
const toggle = vi.fn();

vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("next/link", () => ({
  default: ({ children, href, onClick, ...rest }: ComponentProps<"a">) => (
    <a href={href} onClick={(e) => { e.preventDefault(); onClick?.(e); }} {...rest}>{children}</a>
  ),
}));
const user = { id: "u1", email: "coach@northside.example" };
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user, loading: false, signOut }),
}));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "dark", toggle }) }));
vi.mock("@/lib/useMe", () => ({
  useMe: () => null,
  needsHandle: () => true,
  clearMe: () => clearMe(),
}));
vi.mock("@/lib/useIsDesktopLayout", () => ({ useIsDesktopLayout: () => isDesktop }));
vi.mock("@/lib/useBodyScrollLock", () => ({ useBodyScrollLockBelowLg: vi.fn() }));
vi.mock("@/lib/api", () => ({ getGames: vi.fn() }));

import { Sidebar } from "@/components/Sidebar";
import { getGames } from "@/lib/api";
import { clearGamesCache, updateGamesCache } from "@/lib/gamesCache";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function game(n: number, extra: Partial<Game> = {}): Game {
  return {
    id: `g${n}`, title: `Game ${n}`, status: "ready", progress: 100, progress_stage: null,
    created_at: "2026-09-21T12:00:00Z", clip_count: 40 + n, ...extra,
  };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  pathname = "/games";
  isDesktop = true;
  vi.clearAllMocks();
  clearGamesCache();
  // jsdom lays nothing out, and restoreFocusTo skips an element with no box.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const render = () => act(async () => root.render(<Sidebar />));
const links = () => [...host.querySelectorAll<HTMLAnchorElement>("aside a")];
const link = (href: string) => links().find((a) => a.getAttribute("href") === href);
const button = (name: string) =>
  [...host.querySelectorAll("button")].find(
    (b) => b.textContent === name || b.getAttribute("aria-label")?.startsWith(name),
  )!;
const click = (el: HTMLElement) => act(async () => el.click());
const escape = () =>
  act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
const menuOpen = () => document.getElementById("account-menu") !== null;

describe("Sidebar recent games", () => {
  it("lists the five newest known games without requesting anything", async () => {
    updateGamesCache([1, 2, 3, 4, 5, 6].map((n) => game(n)));
    await render();
    const hrefs = links().map((a) => a.getAttribute("href")).filter((h) => h?.startsWith("/games/"));
    expect(hrefs).toEqual(["/games/g1", "/games/g2", "/games/g3", "/games/g4", "/games/g5"]);
    expect(getGames).not.toHaveBeenCalled();
  });

  it("shows no section when nothing is known, and picks the list up when it lands", async () => {
    await render();
    expect(host.textContent).not.toContain("Recent games");
    await act(async () => updateGamesCache([game(1)]));
    expect(link("/games/g1")!.textContent).toContain("41 clips");
    await act(async () => clearGamesCache());
    expect(host.textContent).not.toContain("Recent games");
  });

  it("claims no status or clip count for a game that is not ready", async () => {
    updateGamesCache([game(1, { status: "processing", clip_count: 0 })]);
    await render();
    expect(link("/games/g1")!.textContent).not.toMatch(/clip|process/i);
  });
});

describe("Sidebar current item", () => {
  const highlighted = () =>
    links().filter((a) => a.className.split(/\s+/).includes("bg-surface-high"))
      .map((a) => a.getAttribute("href"));

  it("highlights Library on the Library", async () => {
    await render();
    expect(link("/games")!.getAttribute("aria-current")).toBe("page");
    expect(highlighted()).toEqual(["/games"]);
  });

  it("highlights the open game when it is listed, and only that", async () => {
    pathname = "/games/g2";
    updateGamesCache([game(1), game(2)]);
    await render();
    expect(link("/games/g2")!.getAttribute("aria-current")).toBe("page");
    expect(link("/games")!.getAttribute("aria-current")).toBe("true");
    expect(highlighted()).toEqual(["/games/g2"]);
  });

  it("falls back to Library for a game that is not listed", async () => {
    pathname = "/games/old";
    updateGamesCache([game(1)]);
    await render();
    expect(highlighted()).toEqual(["/games"]);
  });

  it("marks Upload as current on /upload", async () => {
    pathname = "/upload";
    await render();
    expect(link("/upload")!.getAttribute("aria-current")).toBe("page");
    expect(highlighted()).toEqual([]);
  });
});

describe("Sidebar account menu", () => {
  it("opens, and Escape closes it back onto its trigger", async () => {
    await render();
    expect(menuOpen()).toBe(false);
    await click(button("Account"));
    expect(menuOpen()).toBe(true);
    await escape();
    expect(menuOpen()).toBe(false);
    expect(document.activeElement).toBe(button("Account"));
  });

  it("closes on a press outside it", async () => {
    await render();
    await click(button("Account"));
    await act(async () => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(menuOpen()).toBe(false);
  });

  it("clears the cached profile before signing out, and leaves the games cache", async () => {
    updateGamesCache([game(1)]);
    await render();
    await click(button("Account"));
    await click(button("Sign out"));
    expect(clearMe).toHaveBeenCalledOnce();
    expect(signOut).toHaveBeenCalledOnce();
    expect(clearMe.mock.invocationCallOrder[0]).toBeLessThan(signOut.mock.invocationCallOrder[0]);
    expect(link("/games/g1")).toBeDefined();
  });

  it("in the drawer, Escape closes the menu first and the drawer second", async () => {
    isDesktop = false;
    await render();
    const aside = host.querySelector("aside")!;
    expect(aside.hasAttribute("inert")).toBe(true);
    await click(button("Open navigation"));
    expect(aside.getAttribute("role")).toBe("dialog");
    expect(document.activeElement).toBe(button("Close navigation"));

    await click(button("Account"));
    await escape();
    expect(menuOpen()).toBe(false);
    expect(aside.getAttribute("role")).toBe("dialog");

    await escape();
    expect(aside.hasAttribute("role")).toBe(false);
    expect(aside.hasAttribute("inert")).toBe(true);
    expect(document.activeElement).toBe(button("Open navigation"));
  });

  it("in the drawer, Tab from the last visible control wraps instead of leaving", async () => {
    // The account trigger is last while its menu is closed. The menu's own
    // buttons must not be in the DOM then, or the trap lets this Tab through.
    isDesktop = false;
    await render();
    await click(button("Open navigation"));
    await act(async () => {
      button("Account").focus();
      button("Account").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(host.querySelector('aside a[href="/"]'));
  });

  it("closes the drawer on navigate, and the menu with it", async () => {
    isDesktop = false;
    await render();
    await click(button("Open navigation"));
    await click(button("Account"));
    await click(link("/collections")!);
    expect(host.querySelector("aside")!.hasAttribute("role")).toBe(false);
    expect(menuOpen()).toBe(false);
  });
});
