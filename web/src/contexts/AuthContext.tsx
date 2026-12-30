"use client";

import { createContext, useContext, useEffect, useState, useCallback, useRef, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { type Session, type User } from "@supabase/supabase-js";
import { authRedirect } from "@/lib/authRoutes";
import { createClient } from "@/lib/supabase";
import { clearGamesCache, prefetchGames } from "@/lib/gamesCache";
import { resetUploadStore } from "@/lib/uploadStore";
import { clearMe, fetchMe } from "@/lib/useMe";

interface AuthState {
  user: User | null;
  session: Session | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({
  user: null,
  session: null,
  loading: true,
  signOut: async () => {},
});

/** Drops this browser's Supabase session, whatever the server says. The names
 *  are the ones lib/authHint.ts looks for. */
function forgetSessionCookies() {
  for (const cookie of document.cookie.split("; ")) {
    const name = cookie.split("=")[0];
    if (/^sb-.+-auth-token(\.\d+)?$/.test(name)) document.cookie = `${name}=; path=/; max-age=0`;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  // Use a ref so the client is created once and never changes reference between renders
  const supabaseRef = useRef(createClient());
  const supabase = supabaseRef.current;

  // Whose games are in the module cache. Compared rather than the event name
  // so every way the identity can change is covered by one branch (CF-299).
  const lastUserIdRef = useRef<string | null>(null);
  // Whether any session has resolved yet. Distinct from `lastUserIdRef` being
  // null, which cannot tell "this page has never resolved a session" from
  // "this page is signed out" — and those need opposite handling below.
  const resolvedOnceRef = useRef(false);

  // Nobody signed in may still be looking at a private page (CF-73): it is the
  // previous person's games. The middleware only sees page requests, and a
  // sign-out here, in another tab, or by a dead refresh token makes none.
  // Only after someone *was* signed in on this page: a session that has not
  // loaded is not a sign-out, and the middleware has already let it in.
  const router = useRouter();
  const pathname = usePathname();
  const wasSignedInRef = useRef(false);
  const signingOutRef = useRef(false);
  const signedIn = Boolean(session?.user);
  useEffect(() => {
    if (signedIn) {
      wasSignedInRef.current = true;
      return;
    }
    if (!wasSignedInRef.current) return;
    // Asked for: home, from any page. Otherwise, and for Back into a private
    // page afterwards: the login page, which returns them to it.
    const target = signingOutRef.current ? "/" : authRedirect(pathname, false);
    signingOutRef.current = false;
    if (target && target !== pathname) router.replace(target);
  }, [signedIn, pathname, router]);

  const onSessionRef = useRef<(session: Session | null) => void>(() => {});
  useEffect(() => {
    // Both entry points go through here so the ref's first assignment is
    // correct whichever resolves first.
    const onSession = (session: Session | null) => {
      // `?.user?.id`, not `?.user.id`: a session whose user failed to
      // deserialise would throw here, before `setLoading(false)` below, and
      // strand the whole app on the loading screen.
      const userId = session?.user?.id ?? null;
      if (!resolvedOnceRef.current) {
        // First resolution on this page. Any `getMe()` already in flight was
        // issued microseconds ago by a consumer's own effect, under this same
        // session, so it is the fetch we want rather than one to invalidate.
        resolvedOnceRef.current = true;
        lastUserIdRef.current = userId;
      } else if (userId !== lastUserIdRef.current) {
        // A change *after* the page has settled, which includes signing in
        // from a tab that was signed out. That case has no previous id, and
        // the guard this replaced skipped it for that reason — wrongly.
        // Consumers pass a constant `enabled` (PostGrid and ClipModal pass
        // SOCIAL_ENABLED), so such a tab already has an anonymous `getMe()`
        // in flight; without dropping it, `fetchMe()` below dedupes onto that
        // request, it 401s, and its catch publishes null over the user who
        // just signed in. The refetch then silently does nothing on the one
        // path it exists for.
        clearGamesCache();
        clearMe();
        // The upload in flight, too (CF-70): its progress would otherwise show
        // to the next user, and its completion would claim the game under
        // their session.
        resetUploadStore();
        lastUserIdRef.current = userId;
        // After the clears, so it cannot dedupe onto what they invalidated.
        if (userId !== null) void fetchMe();
      }
      setSession(session);
      setLoading(false);
      // Order is load-bearing: prefetchGames() returns early while a promise
      // from the previous identity is still in flight, so a clear after it
      // would leave this user with no fetch at all.
      // Keyed on the id rather than the session object: a session whose user
      // failed to deserialise is still truthy, and prefetching for it issues a
      // request on behalf of nobody.
      if (userId !== null) prefetchGames();
    };
    onSessionRef.current = onSession;

    // Get initial session — kick off the games prefetch immediately so the
    // library page has data ready before the user even navigates there.
    supabase.auth.getSession().then(({ data }: { data: { session: Session | null } }) => {
      onSession(data.session);
    });

    // Listen for auth changes (sign-in, token refresh, sign-out).
    //
    // Keyed on the user id rather than on `_event`, which is why the event is
    // still ignored. A null session is not the only identity change: `/login`
    // is reachable while signed in (middleware guards only the protected
    // prefixes, and the page has no already-signed-in redirect), so signing
    // into a second account emits SIGNED_IN with a live session and never a
    // null one. An event- or null-gated clear misses that path entirely, and
    // the next prefetch no-ops against the previous user's still-fresh cache.
    // The id comparison also means TOKEN_REFRESHED and USER_UPDATED, which
    // carry the same id, cannot throw away a warm cache.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event: string, session: Session | null) => {
        onSession(session);
      }
    );

    return () => subscription.unsubscribe();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signOut = useCallback(async () => {
    signingOutRef.current = true;
    const result = await supabase.auth.signOut().catch((error: unknown) => ({ error }));
    // Offline, or the auth server is down: Supabase keeps the session, so the
    // page would look signed out and a reload would bring the account back.
    if (result?.error) forgetSessionCookies();
    // Usually a repeat of the SIGNED_OUT event, but a failure sends none.
    onSessionRef.current(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user: session?.user ?? null,
        session,
        loading,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
