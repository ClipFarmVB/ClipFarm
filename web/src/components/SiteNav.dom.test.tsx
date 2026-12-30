// @vitest-environment jsdom
//
// Which navigation shows, before and after the session resolves (CF-73).
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let auth: { user: { id: string; email: string } | null; loading: boolean };
let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: ComponentProps<"a">) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ ...auth, signOut: vi.fn() }) }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "dark", toggle: vi.fn() }) }));
vi.mock("@/lib/useIsDesktopLayout", () => ({ useIsDesktopLayout: () => true }));

import { SiteNav } from "@/components/SiteNav";
import { AUTH_HINT_SCRIPT, SIGNED_IN_CLASS } from "@/lib/authHint";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const html = document.documentElement;
const someone = { id: "u1", email: "coach@northside.example" };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  pathname = "/";
  html.className = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (next: typeof auth) => {
  auth = next;
  act(() => root.render(<SiteNav />));
};
const sidebar = () => host.querySelector("#app-sidebar");
const signUp = () => host.querySelector('a[href="/signup"]');

describe("SiteNav", () => {
  it("mounts both while loading and leaves the hint alone", () => {
    html.classList.add(SIGNED_IN_CLASS);
    render({ user: null, loading: true });
    expect(sidebar()!.closest(".signed-out\\:hidden")).not.toBeNull();
    expect(signUp()!.closest(".signed-in\\:hidden")).not.toBeNull();
    expect(html.classList.contains(SIGNED_IN_CLASS)).toBe(true);
  });

  it("corrects a wrong hint once the session resolves", () => {
    html.classList.add(SIGNED_IN_CLASS);
    render({ user: null, loading: true });
    render({ user: null, loading: false });
    expect(html.classList.contains(SIGNED_IN_CLASS)).toBe(false);
    expect(sidebar()).toBeNull();
    expect(signUp()).not.toBeNull();
  });

  it("switches on sign-in and on sign-out", () => {
    render({ user: null, loading: false });
    render({ user: someone, loading: false });
    expect(html.classList.contains(SIGNED_IN_CLASS)).toBe(true);
    expect(signUp()).toBeNull();
    expect(sidebar()).not.toBeNull();
    render({ user: null, loading: false });
    expect(html.classList.contains(SIGNED_IN_CLASS)).toBe(false);
    expect(sidebar()).toBeNull();
  });

  it("marks the page you are on in the top bar", () => {
    pathname = "/login";
    render({ user: null, loading: false });
    expect(host.querySelector('a[href="/login"]')!.getAttribute("aria-current")).toBe("page");
    expect(signUp()!.hasAttribute("aria-current")).toBe(false);
  });
});

describe("AUTH_HINT_SCRIPT", () => {
  const hint = (cookie: string) => {
    html.className = "";
    const get = vi.spyOn(document, "cookie", "get").mockReturnValue(cookie);
    new Function(AUTH_HINT_SCRIPT)();
    get.mockRestore();
    return html.classList.contains(SIGNED_IN_CLASS);
  };

  it.each([
    ["one cookie", "sb-abc-auth-token=base64-x"],
    ["chunked, after another cookie", "theme=dark; sb-abc-auth-token.0=base64-x; sb-abc-auth-token.1=y"],
  ])("guesses signed in: %s", (_name, cookie) => expect(hint(cookie)).toBe(true));

  it.each([
    ["no cookies", ""],
    ["an abandoned Google sign-in", "sb-abc-auth-token-code-verifier=base64-x"],
    ["an emptied cookie", "sb-abc-auth-token=; theme=dark"],
    ["a name that only ends the same way", "not-sb-abc-auth-token=x"],
  ])("guesses signed out: %s", (_name, cookie) => expect(hint(cookie)).toBe(false));
});
