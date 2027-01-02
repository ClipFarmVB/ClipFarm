// @vitest-environment jsdom
//
// CF-299: the games cache is cleared when the signed-in identity changes, and
// the clear lives here rather than in the sign-out button.
//
// This file exists because the unit tests on `gamesCache` could not see the
// call site at all: deleting the `clearGamesCache()` line from AuthContext left
// every one of them green, so the cache had a well-tested clear that nothing
// was proven to call. That is the shape of bug this repo keeps finding — the
// helper is pinned, the wiring is not.
//
// The account-switch case is the one the card missed. `/login` is reachable
// while signed in, so signing into a second account emits SIGNED_IN carrying a
// live session and never a null one; a clear gated on the event name, or on the
// session being null, does not fire and the incoming user's prefetch no-ops
// against a cache that is still fresh with the outgoing user's library.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  clearGamesCache: vi.fn(),
  clearMe: vi.fn(),
  fetchMe: vi.fn(() => Promise.resolve(null)),
  prefetchGames: vi.fn(),
  resetUploadStore: vi.fn(),
  emit: null as null | ((event: string, session: unknown) => void),
  initialSession: null as unknown,
  pathname: "/",
  router: { replace: vi.fn() },
  signOut: vi.fn(),
}));

// One router for every call: the real one is stable too, and an effect keys on it.
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => mocks.router,
}));

vi.mock("@/lib/gamesCache", () => ({
  clearGamesCache: mocks.clearGamesCache,
  prefetchGames: mocks.prefetchGames,
}));

vi.mock("@/lib/useMe", () => ({ clearMe: mocks.clearMe, fetchMe: mocks.fetchMe }));
vi.mock("@/lib/uploadStore", () => ({ resetUploadStore: mocks.resetUploadStore }));

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: {
      getSession: () => Promise.resolve({ data: { session: mocks.initialSession } }),
      onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
        mocks.emit = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      signOut: mocks.signOut,
    },
  }),
}));

import { AuthProvider, useAuth } from "@/contexts/AuthContext";

const sessionFor = (id: string) => ({ user: { id } });

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.emit = null;
  mocks.initialSession = null;
  mocks.pathname = "/";
  // As Supabase does: the event first, then the promise.
  mocks.signOut.mockImplementation(async () => {
    mocks.emit?.("SIGNED_OUT", null);
    return { error: null };
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Mount the provider and settle the initial getSession() resolution. */
async function mount(initial: unknown = null) {
  mocks.initialSession = initial;
  await act(async () => {
    root.render(<AuthProvider>{null}</AuthProvider>);
  });
}

/** Deliver an auth-state change the way Supabase would. */
async function emit(event: string, session: unknown) {
  await act(async () => {
    mocks.emit?.(event, session);
  });
}

describe("AuthProvider — clearing the games cache on an identity change (CF-299)", () => {
  it("clears on sign-out", async () => {
    await mount(sessionFor("user-a"));
    mocks.clearGamesCache.mockClear();

    await emit("SIGNED_OUT", null);

    expect(mocks.clearGamesCache).toHaveBeenCalledTimes(1);
  });

  it("clears when another account signs in without a sign-out first", async () => {
    // No null session is ever delivered on this path.
    await mount(sessionFor("user-a"));
    mocks.clearGamesCache.mockClear();

    await emit("SIGNED_IN", sessionFor("user-b"));

    expect(mocks.clearGamesCache).toHaveBeenCalledTimes(1);
  });

  it("does not clear a warm cache on a token refresh", async () => {
    await mount(sessionFor("user-a"));
    mocks.clearGamesCache.mockClear();

    await emit("TOKEN_REFRESHED", sessionFor("user-a"));
    await emit("USER_UPDATED", sessionFor("user-a"));

    expect(mocks.clearGamesCache).not.toHaveBeenCalled();
  });

  it("does not clear on the first resolution, when there is nothing to drop", async () => {
    await mount(sessionFor("user-a"));

    expect(mocks.clearGamesCache).not.toHaveBeenCalled();
    expect(mocks.prefetchGames).toHaveBeenCalled();
  });

  it("clears the profile cache on the same identity change, not just the games one", async () => {
    // clearMe() is otherwise reachable only from the sign-out button, so the
    // switch path leaves `fetchMe()` returning the previous user's profile
    // from its `if (_me) return`. Clearing one cache and not the other here is
    // the same disclosure with a different noun.
    await mount(sessionFor("user-a"));
    mocks.clearMe.mockClear();

    await emit("SIGNED_IN", sessionFor("user-b"));

    expect(mocks.clearMe).toHaveBeenCalledTimes(1);
  });

  it("resets the upload in flight on the same identity change (CF-70)", async () => {
    // The XHR cannot be aborted, so without this the outgoing user's upload
    // keeps publishing progress to the incoming one — and completes the game
    // under their session.
    await mount(sessionFor("user-a"));
    mocks.resetUploadStore.mockClear();

    await emit("SIGNED_IN", sessionFor("user-b"));

    expect(mocks.resetUploadStore).toHaveBeenCalledTimes(1);
  });

  it("does not reset the upload on a token refresh", async () => {
    await mount(sessionFor("user-a"));
    mocks.resetUploadStore.mockClear();

    await emit("TOKEN_REFRESHED", sessionFor("user-a"));

    expect(mocks.resetUploadStore).not.toHaveBeenCalled();
  });

  it("does not clear the profile cache on a token refresh", async () => {
    await mount(sessionFor("user-a"));
    mocks.clearMe.mockClear();

    await emit("TOKEN_REFRESHED", sessionFor("user-a"));

    expect(mocks.clearMe).not.toHaveBeenCalled();
  });

  it("survives a session whose user did not deserialise", async () => {
    // `session?.user.id` would throw here — before setLoading(false) — and
    // strand the app on the loading screen.
    await mount(sessionFor("user-a"));

    mocks.prefetchGames.mockClear();

    await expect(emit("SIGNED_IN", { user: undefined })).resolves.not.toThrow();

    expect(mocks.clearGamesCache).toHaveBeenCalledTimes(1);
    // The husk is still truthy, so a session-keyed guard would prefetch on
    // behalf of nobody. Keyed on the id, it does not.
    expect(mocks.prefetchGames).not.toHaveBeenCalled();
  });

  it("does not refetch the profile on the way out", async () => {
    // Sign-out clears and stops. Without the guard the clear is followed by a
    // getMe() as a signed-out user — a guaranteed 401 on every sign-out, which
    // is the same noise the games cache spends a paragraph avoiding.
    await mount(sessionFor("user-a"));
    mocks.fetchMe.mockClear();

    await emit("SIGNED_OUT", null);

    expect(mocks.clearMe).toHaveBeenCalledTimes(1);
    expect(mocks.fetchMe).not.toHaveBeenCalled();
  });

  it("refetches the profile only after clearing it, never before", async () => {
    // Reversed, the fetch resolves into the cache the clear then empties, and
    // the incoming user is blank again by a different route.
    await mount(sessionFor("user-a"));
    mocks.clearMe.mockClear();
    mocks.fetchMe.mockClear();

    await emit("SIGNED_IN", sessionFor("user-b"));

    expect(mocks.clearMe.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.fetchMe.mock.invocationCallOrder[0],
    );
  });

  it("does not prefetch when the session is gone", async () => {
    // Without the `if (session)` guard the sign-out itself fires a getGames()
    // as a signed-out user — a guaranteed 401, and one that repopulates
    // nothing, so it is pure noise on every sign-out.
    await mount(sessionFor("user-a"));
    mocks.prefetchGames.mockClear();

    await emit("SIGNED_OUT", null);

    expect(mocks.prefetchGames).not.toHaveBeenCalled();
  });

  it("clears before prefetching, or the incoming user gets no fetch at all", async () => {
    // prefetchGames() returns early while a promise from the previous identity
    // is in flight, so the order is the whole behaviour, not a tidiness point.
    await mount(sessionFor("user-a"));
    mocks.clearGamesCache.mockClear();
    mocks.prefetchGames.mockClear();

    await emit("SIGNED_IN", sessionFor("user-b"));

    const cleared = mocks.clearGamesCache.mock.invocationCallOrder[0];
    const prefetched = mocks.prefetchGames.mock.invocationCallOrder[0];
    expect(cleared).toBeLessThan(prefetched);
  });
});

describe("AuthProvider — leaving a private page when nobody is signed in (CF-73)", () => {
  function Grab() {
    const { user, signOut } = useAuth();
    return <button onClick={() => void signOut()}>{user ? "in" : "out"}</button>;
  }
  const signOut = async () => container.querySelector("button")!.click();
  const render = () => act(async () => root.render(<AuthProvider><Grab /></AuthProvider>));
  const open = async (pathname: string, session: unknown) => {
    mocks.pathname = pathname;
    mocks.initialSession = session;
    await render();
  };
  const replace = mocks.router.replace;

  it.each(["/games/abc", "/collections", "/u/someone"])("goes home from %s on sign-out", async (path) => {
    await open(path, sessionFor("user-a"));
    expect(replace).not.toHaveBeenCalled();
    await act(() => signOut());
    expect(replace.mock.calls).toEqual([["/"]]);
  });

  it("stays put when signing out on the home page", async () => {
    await open("/", sessionFor("user-a"));
    await act(() => signOut());
    expect(replace).not.toHaveBeenCalled();
  });

  it("asks for a login when the session ends some other way, or on Back", async () => {
    await open("/games/abc", sessionFor("user-a"));
    await emit("SIGNED_OUT", null); // another tab, or a dead refresh token
    expect(replace.mock.calls).toEqual([["/login?next=%2Fgames%2Fabc"]]);

    replace.mockClear();
    mocks.pathname = "/";
    await render();
    mocks.pathname = "/collections";
    await render();
    expect(replace.mock.calls).toEqual([["/login?next=%2Fcollections"]]);
  });

  it("leaves a public page alone when the session ends some other way", async () => {
    await open("/u/someone", sessionFor("user-a"));
    await emit("SIGNED_OUT", null);
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not take a session that never loaded for a sign-out", async () => {
    await open("/games", null);
    expect(replace).not.toHaveBeenCalled();
  });

  it.each([
    ["an error", async () => ({ error: new Error("offline") })],
    ["a rejection", async () => { throw new Error("offline"); }],
  ])("signs this browser out even when the server cannot: %s", async (_name, result) => {
    const set = vi.spyOn(document, "cookie", "set");
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "theme=dark; sb-x-auth-token.0=a; sb-x-auth-token.1=b; sb-x-auth-token-code-verifier=c",
    );
    mocks.signOut.mockImplementation(result);
    await open("/games", sessionFor("user-a"));
    await act(() => signOut());

    expect(set.mock.calls.map(([c]) => c)).toEqual([
      "sb-x-auth-token.0=; path=/; max-age=0",
      "sb-x-auth-token.1=; path=/; max-age=0",
    ]);
    expect(mocks.clearGamesCache).toHaveBeenCalled();
    expect(container.textContent).toBe("out");
    expect(replace.mock.calls).toEqual([["/"]]);
    vi.restoreAllMocks();
  });
});
