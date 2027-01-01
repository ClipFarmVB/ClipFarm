/**
 * Which navigation to paint before anyone knows who is signed in (CF-73).
 *
 * Signed-in users get the sidebar and signed-out visitors the top bar, but the
 * session only resolves after hydration. So the server sends both, and
 * `html.signed-in` decides in CSS which one shows (the `signed-in:` and
 * `signed-out:` variants in globals.css). This script sets that class in the
 * <head>, before first paint, as the theme's does.
 *
 * It asks only whether a Supabase session cookie *exists*, never what is in
 * it. That is a good guess rather than a check, and nothing is protected by it:
 * `src/proxy.ts` has already validated the session on the same request, and
 * clears the cookies of one that is dead, so an expired session arrives here
 * with no cookie. SiteNav replaces the guess with the real answer.
 *
 * The name is `sb-<project>-auth-token`, or `.0`, `.1`… when split into chunks.
 * `-auth-token-code-verifier` is not a session: it is left by a Google sign-in
 * that was started and abandoned.
 */
export const SIGNED_IN_CLASS = "signed-in";

export const AUTH_HINT_SCRIPT =
  `try{if(/(?:^|; )sb-[^=;]+-auth-token(?:\\.\\d+)?=[^;]/.test(document.cookie))` +
  `document.documentElement.classList.add('${SIGNED_IN_CLASS}')}catch(e){}`;
