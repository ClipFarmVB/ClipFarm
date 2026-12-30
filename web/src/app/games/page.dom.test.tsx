// @vitest-environment jsdom
//
// Two suites share this file, and one set of module mocks:
//
// - CF-304 (#354): "A failed fetch renders an error, never an affirmative 'you
//   have none'." The empty-state body already carried `!error`; the header
//   subtitle did not, so a failed games fetch put "No games yet" directly above
//   the red error card.
// - CF-221 R8-M1: the Library must not judge one user's games against another
//   user's onboarding record. Another tab signing in as a different account
//   changes `user` under a mounted Library; the list loaded for the previous
//   user must not survive into the new user's panel.
// - CF-221 R10-M1: signing out under a mounted Library must not remount it into
//   an unauthenticated `fetchGames()`, whose 401 left a red error card.
// - CF-70: an upload that finishes while the Library is open must put its game
//   in the list. The upload store writes the row into the cache and the status
//   strip above the list announces it; a list that still lacked the game
//   contradicted the strip until the user left and came back. The list it
//   takes must also survive the Library's own slower load settling afterwards
//   (R8-M1): the loaders answer out of order, and the latest one owns the page.
//
// `fetchGames` is a single mock whose behaviour each test sets: by default it
// hands back the in-flight prefetch (or never settles), which is what the
// account-switch test drives; the CF-304 tests override it per test.
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Game, UploadTicket } from "@/lib/api";
import { FALLBACK_UPLOAD_CONFIG } from "@/lib/uploadLimits";

let authUser: { id: string } | null = null;
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: authUser, session: null, loading: false, signOut: async () => {} }),
}));

let cached: Game[] | null = null;
let inflight: Promise<Game[]> | null = null;
const fetchGames = vi.hoisted(() => vi.fn());
vi.mock("@/lib/gamesCache", () => ({
  fetchGames,
  getCachedGames: () => cached,
  getInflightGames: () => inflight,
  updateGamesCache: vi.fn(),
  // What the upload store calls on completion: prepend to a warm cache, as the
  // real one does, so the page's re-read finds the row.
  addGameToCache: (g: Game) => { if (cached) cached = [g, ...cached]; },
}));

// The upload store's completion path, mocked to settle at once; the store
// itself is the real module so the Library's subscription is exercised.
const ticket: UploadTicket = {
  game_id: "uploaded",
  mode: "single",
  content_type: "video/mp4",
  expires_in: 3600,
  upload_url: "https://r2.example/put",
  upload_id: null,
  part_size_bytes: null,
  parts: [],
};
vi.mock("@/lib/api", () => ({
  getUploadConfig: () => Promise.resolve(FALLBACK_UPLOAD_CONFIG),
  deleteGame: vi.fn(),
  renameGame: vi.fn(),
  createUpload: () => Promise.resolve(ticket),
  completeUpload: () => Promise.resolve(game("uploaded", "queued")),
}));
vi.mock("@/lib/upload", () => ({ uploadFileToR2: () => Promise.resolve([]) }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: ComponentProps<"a">) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import GamesPage from "@/app/games/page";
import { onboardingKey, readOnboarding } from "@/lib/onboarding";
import { getUploadSnapshot, resetUploadStore, startUpload } from "@/lib/uploadStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function game(id: string, status: Game["status"]): Game {
  return { id, title: id, status, progress: 0, progress_stage: null, created_at: "2026-01-01T00:00:00Z" };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  fetchGames.mockImplementation(() => inflight ?? new Promise<Game[]>(() => {}));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
  localStorage.clear();
  authUser = null;
  cached = null;
  inflight = null;
  // The upload store is module state and outlives each case by design.
  resetUploadStore();
});

describe("the games page", () => {
  it("does not say there are no games when the load failed", async () => {
    authUser = { id: "cf304" };
    fetchGames.mockRejectedValue(new Error("Network down"));
    await act(async () => {
      root.render(<GamesPage />);
    });

    expect(host.textContent).toContain("Network down");
    expect(host.textContent).not.toContain("No games yet");
  });

  it("still says so when the load succeeded with none", async () => {
    authUser = { id: "cf304" };
    fetchGames.mockResolvedValue([]);
    await act(async () => {
      root.render(<GamesPage />);
    });

    expect(host.textContent).toContain("No games yet");
  });
});

const panel = () => host.querySelector('section[aria-labelledby="onboarding-heading"]');

describe("Library with the demo game", () => {
  it("links the demo game from the onboarding panel as the worked example", async () => {
    authUser = { id: "demo-link" };
    fetchGames.mockResolvedValue([{ ...game("demo-copy", "ready"), is_sample: true }]);
    await act(async () => { root.render(<GamesPage />); });

    expect(panel()).not.toBeNull();
    const links = Array.from(host.querySelectorAll('a[href="/games/demo-copy"]'));
    expect(links.map((a) => a.textContent)).toContain("See an example");
  });

  it("shows no example link when the account has no demo game", async () => {
    // A game the api did not flag must not be linked as the example, so the
    // list is not empty: an empty one would pass however the id is chosen.
    authUser = { id: "demo-none" };
    fetchGames.mockResolvedValue([{ ...game("own-processing", "processing"), is_sample: false }]);
    await act(async () => { root.render(<GamesPage />); });

    expect(panel()).not.toBeNull();
    expect(host.textContent).not.toContain("See an example");
  });
});

describe("Library across an account switch", () => {
  it("does not mark the new user done from the previous user's games", async () => {
    // User A, with a ready game, has the Library open.
    authUser = { id: "switch-a" };
    cached = [game("a-ready", "ready")];
    await act(async () => { root.render(<GamesPage />); });
    expect(readOnboarding("switch-a")).toBe("done");

    // Another tab signs in as B. AuthContext clears the cache and starts B's
    // prefetch before the re-render.
    let resolveB!: (games: Game[]) => void;
    authUser = { id: "switch-b" };
    cached = null;
    inflight = new Promise<Game[]>((r) => { resolveB = r; });
    await act(async () => { root.render(<GamesPage />); });

    expect(localStorage.getItem(onboardingKey("switch-b"))).toBeNull();
    expect(readOnboarding("switch-b")).toBeNull();
    expect(host.textContent).not.toContain("a-ready");

    // B's own (empty) list arrives: B is a new user and sees the panel.
    await act(async () => { resolveB([]); });
    expect(readOnboarding("switch-b")).toBeNull();
    expect(panel()).not.toBeNull();
  });
});

describe("Library across a sign-out", () => {
  it("makes no request and shows no error once the user is signed out", async () => {
    authUser = { id: "signout-a" };
    cached = [game("a-ready", "ready")];
    await act(async () => { root.render(<GamesPage />); });
    expect(host.textContent).toContain("a-ready");

    // Sign-out: AuthContext clears the cache and, with no user, starts no
    // prefetch. An unauthenticated fetch here would 401.
    fetchGames.mockRejectedValue(new Error("401 Unauthorized"));
    authUser = null;
    cached = null;
    inflight = null;
    await act(async () => { root.render(<GamesPage />); });

    expect(fetchGames).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("401");
    expect(host.textContent).not.toContain("a-ready");
  });
});

describe("Library while an upload finishes (CF-70)", () => {
  it("shows the game as soon as the upload store says it is uploaded", async () => {
    // The user started an upload, left for the Library, and the list was
    // fresh with nothing active, so nothing is fetching or polling.
    authUser = { id: "upload-a" };
    cached = [game("a-ready", "ready")];
    await act(async () => { root.render(<GamesPage />); });
    expect(host.textContent).toContain("a-ready");
    expect(host.textContent).not.toContain("uploaded");

    // The transfer lands while the Library is still open.
    await act(async () => {
      await startUpload(new File(["x"], "match.mp4", { type: "video/mp4" }), {
        title: "uploaded",
        condense: false,
        duration: null,
      });
    });
    expect(getUploadSnapshot().phase).toBe("done");

    // The row the store wrote into the cache is in the list, without a
    // request: the cache already had it.
    expect(host.querySelector('a[href="/games/uploaded"]')).not.toBeNull();
    expect(host.textContent).toContain("2 games");
    expect(fetchGames).not.toHaveBeenCalled();
  });

  it("recovers from a failed mount load when the upload lands on a cold cache", async () => {
    // The Library's own load failed, so the error card is up and the cache
    // stayed cold; the upload already in flight then finishes while the user
    // sits there (R7-M1).
    authUser = { id: "upload-b" };
    fetchGames.mockRejectedValueOnce(new Error("Network down"));
    await act(async () => { root.render(<GamesPage />); });
    expect(host.textContent).toContain("Network down");

    // The row had no warm cache to land in, so the page has to ask — and by
    // now the api answers. That list is the recovery the error card was
    // waiting for, not something to hold behind it.
    fetchGames.mockResolvedValue([game("uploaded", "queued"), game("a-ready", "ready")]);
    await act(async () => {
      await startUpload(new File(["x"], "match.mp4", { type: "video/mp4" }), {
        title: "uploaded",
        condense: false,
        duration: null,
      });
    });
    expect(getUploadSnapshot().phase).toBe("done");

    expect(fetchGames).toHaveBeenCalledTimes(2);
    expect(host.querySelector('a[href="/games/uploaded"]')).not.toBeNull();
    expect(host.textContent).toContain("2 games");
    expect(host.textContent).not.toContain("Network down");
  });

  it("reports a cold-cache fetch that fails rather than leaving the skeletons up", async () => {
    // Mounted on a cold cache with the load still pending (the mock's default
    // never settles), so the skeletons are up when the upload lands and the
    // fetch it makes fails. That failure is the first answer the page gets.
    authUser = { id: "upload-c" };
    await act(async () => { root.render(<GamesPage />); });
    expect(host.querySelector(".skeleton")).not.toBeNull();

    fetchGames.mockRejectedValue(new Error("Network down"));
    await act(async () => {
      await startUpload(new File(["x"], "match.mp4", { type: "video/mp4" }), {
        title: "uploaded",
        condense: false,
        duration: null,
      });
    });
    expect(getUploadSnapshot().phase).toBe("done");

    expect(host.querySelector(".skeleton")).toBeNull();
    expect(host.textContent).toContain("Network down");
    expect(host.textContent).not.toContain("No games yet");
  });

  it("keeps the list the upload fetched when the slower mount request fails after it", async () => {
    // Mounted on a cold cache with the load still pending (a stuck
    // connection); the upload lands, the fetch it makes answers with the
    // list, and only then does the mount request give up (R8-M1). That
    // failure is older than the list on screen and must not replace it.
    authUser = { id: "upload-d" };
    let rejectMount!: (e: Error) => void;
    fetchGames.mockImplementationOnce(
      () => new Promise<Game[]>((_, reject) => { rejectMount = reject; }),
    );
    await act(async () => { root.render(<GamesPage />); });
    expect(host.querySelector(".skeleton")).not.toBeNull();

    fetchGames.mockResolvedValue([game("uploaded", "queued"), game("a-ready", "ready")]);
    await act(async () => {
      await startUpload(new File(["x"], "match.mp4", { type: "video/mp4" }), {
        title: "uploaded",
        condense: false,
        duration: null,
      });
    });
    expect(getUploadSnapshot().phase).toBe("done");
    expect(fetchGames).toHaveBeenCalledTimes(2);
    expect(host.querySelector('a[href="/games/uploaded"]')).not.toBeNull();
    expect(host.textContent).toContain("2 games");

    // The mount request times out now, after the list it was for is already
    // on screen from a newer answer.
    await act(async () => { rejectMount(new Error("Network down")); });
    expect(host.querySelector('a[href="/games/uploaded"]')).not.toBeNull();
    expect(host.textContent).toContain("2 games");
    expect(host.textContent).not.toContain("Network down");
  });

  // A finished upload stays `done` until dismissed, so every Library visit
  // until then mounts into it. The mount load already covers that; the `done`
  // effect is for a landing seen from here (R11-M1).
  async function finishBeforeMount() {
    await startUpload(new File(["x"], "match.mp4", { type: "video/mp4" }), {
      title: "uploaded",
      condense: false,
      duration: null,
    });
    expect(getUploadSnapshot().phase).toBe("done");
  }

  it("mounted after the upload finished on a cold cache, asks for the list once", async () => {
    authUser = { id: "upload-e" };
    await finishBeforeMount();
    // The mount request answers; a second one, had it been made, fails.
    fetchGames
      .mockResolvedValueOnce([game("uploaded", "queued"), game("a-ready", "ready")])
      .mockRejectedValue(new Error("Network down"));
    await act(async () => { root.render(<GamesPage />); });

    expect(fetchGames).toHaveBeenCalledTimes(1);
    expect(host.querySelector('a[href="/games/uploaded"]')).not.toBeNull();
    expect(host.textContent).not.toContain("Network down");
  });

  it("mounted after the upload finished on a warm cache, keeps the mount request's answer", async () => {
    authUser = { id: "upload-f" };
    cached = [game("a-ready", "ready")];
    await finishBeforeMount();
    // The store prepended the row as `queued`; by now the api has it `ready`.
    expect(cached![0]).toMatchObject({ id: "uploaded", status: "queued" });
    fetchGames.mockResolvedValue([game("uploaded", "ready"), game("a-ready", "ready")]);
    await act(async () => { root.render(<GamesPage />); });

    expect(fetchGames).toHaveBeenCalledTimes(1);
    // A finished game carries no status word, so "Queued" going is the change.
    expect(host.querySelector('a[href="/games/uploaded"]')).not.toBeNull();
    expect(host.textContent).not.toContain("Queued");
  });

  it("on a cold cache, reuses a request already in flight when the upload lands", async () => {
    authUser = { id: "upload-g" };
    fetchGames.mockRejectedValueOnce(new Error("Network down"));
    await act(async () => { root.render(<GamesPage />); });
    expect(fetchGames).toHaveBeenCalledTimes(1);

    // A prefetch started after the store's write is out when `done` lands.
    let resolvePrefetch!: (g: Game[]) => void;
    const prefetch = new Promise<Game[]>((r) => { resolvePrefetch = r; });
    await act(async () => {
      const attempt = startUpload(new File(["x"], "match.mp4", { type: "video/mp4" }), {
        title: "uploaded",
        condense: false,
        duration: null,
      });
      inflight = prefetch;
      await attempt;
    });
    expect(getUploadSnapshot().phase).toBe("done");
    expect(fetchGames).toHaveBeenCalledTimes(1);

    await act(async () => { resolvePrefetch([game("uploaded", "queued")]); });
    expect(host.querySelector('a[href="/games/uploaded"]')).not.toBeNull();
    expect(host.textContent).not.toContain("Network down");
  });
});

describe("Library polling", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("a tick that succeeds after a failed mount load clears the error card", async () => {
    // Rows in state from the cache, so the poll arms; the mount request then
    // fails and the card covers them (R7-M1, R11-N3).
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    authUser = { id: "poll-a" };
    cached = [game("a-queued", "queued")];
    fetchGames.mockRejectedValueOnce(new Error("Network down"));
    await act(async () => { root.render(<GamesPage />); });
    expect(host.textContent).toContain("Network down");

    fetchGames.mockResolvedValue([game("a-queued", "processing")]);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });

    expect(host.textContent).not.toContain("Network down");
    expect(host.textContent).toContain("Processing");
  });
});

describe("Library layout (CF-581)", () => {
  const played = (id: string, extra: Partial<Game> = {}): Game => ({
    ...game(id, "ready"),
    clip_count: 2,
    original_duration: 1864,
    poster_url: `https://r2.example/${id}.jpg?sig=1`,
    rally_marks: [[10, 20, 0.5], [30, 40, 0.94]],
    ...extra,
  });
  const newest = () => host.querySelector('section[aria-label="Newest game"]');
  const show = async (games: Game[]) => {
    authUser = { id: "layout" };
    fetchGames.mockResolvedValue(games);
    await act(async () => { root.render(<GamesPage />); });
  };

  it("leads with the newest finished game and lists the rest once each", async () => {
    await show([game("busy", "processing"), played("new"), played("old")]);
    expect(newest()?.textContent).toContain("new");
    expect(newest()?.textContent).toContain("31:04");
    expect(newest()?.textContent).toContain("94");
    const rows = Array.from(host.querySelectorAll("li")).map((li) => li.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("busy");
    expect(rows[1]).toContain("old");
  });

  it("leads with the user's own game over a newer demo copy", async () => {
    await show([played("demo", { is_sample: true }), played("mine")]);
    expect(newest()?.textContent).toContain("mine");
  });

  it("has no lead card when no game has plays to show", async () => {
    await show([game("busy", "processing"), played("empty", { rally_marks: [], poster_url: null, clip_count: 0 })]);
    expect(newest()).toBeNull();
    expect(host.querySelectorAll("li")).toHaveLength(2);
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain("No clips");
  });

  it("does not download a picture again because its link was re-signed", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await show([game("busy", "processing"), played("new")]);
      const src = () => host.querySelector("img")?.getAttribute("src");
      expect(src()).toContain("new.jpg?sig=1");

      fetchGames.mockResolvedValue([
        game("busy", "processing"), played("new", { poster_url: "https://r2.example/new.jpg?sig=2" }),
      ]);
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(src()).toContain("sig=1");

      // Once the kept link stops working, the newest one is used.
      await act(async () => { host.querySelector("img")!.dispatchEvent(new Event("error")); });
      expect(src()).toContain("sig=2");

      fetchGames.mockResolvedValue([
        game("busy", "processing"), played("new", { poster_url: "https://r2.example/better.jpg?sig=3" }),
      ]);
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(src()).toContain("better.jpg");
    } finally {
      vi.useRealTimers();
    }
  });
});
