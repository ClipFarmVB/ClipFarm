"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Upload, LayoutGrid, Menu, Sun, Moon, FolderOpen, X } from "lucide-react";
import { AccountMenu } from "@/components/AccountMenu";
import { BrandMark } from "@/components/BrandMark";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { SOCIAL_ENABLED } from "@/lib/features";
import { useKnownGames } from "@/lib/gamesCache";
import { useBodyScrollLockBelowLg } from "@/lib/useBodyScrollLock";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { useIsDesktopLayout } from "@/lib/useIsDesktopLayout";
import { useMe } from "@/lib/useMe";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/games",       label: "Library",     icon: LayoutGrid },
  { href: "/collections", label: "Collections", icon: FolderOpen },
] as const;

const RECENT_GAMES = 5;

const recentDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** Marks the highlighted row, on the rail's own edge rather than the row's. */
function CurrentBar() {
  return <span aria-hidden className="absolute inset-y-0 -left-3 w-0.5 bg-brand" />;
}

export function Sidebar() {
  const pathname = usePathname();
  // Below lg the sidebar is an off-canvas drawer; from lg it is a permanent
  // column and `open` stops mattering — the lg: classes pin it open.
  const [open, setOpen] = useState(false);
  const asideRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  // The account menu lives inside the drawer, so it never outlives it.
  const closeDrawer = useCallback(() => {
    setOpen(false);
    setAccountOpen(false);
  }, []);
  const closeAccount = useCallback(() => {
    setAccountOpen(false);
    accountTriggerRef.current?.focus();
  }, []);
  // Everything that navigates from inside the drawer closes it on the way
  // out, so it never sits over the page it just opened. Closing on `pathname`
  // instead would be the cascading-render pattern React warns about, and
  // would miss a tap on the link for the route you are already on.
  const closeOnNavigate = closeDrawer;
  const { user, loading } = useAuth();
  const { theme, toggle } = useTheme();
  // What some page or the sign-in prefetch already loaded; never a request.
  const recentGames = useKnownGames()?.slice(0, RECENT_GAMES) ?? [];
  // Exactly one row is highlighted: the open game's when it is listed, and
  // otherwise the nav item for the section.
  const onRecentGame = recentGames.some((g) => pathname === `/games/${g.id}`);
  // `enabled` false means no /users/me request at all — which is what keeps the
  // flag-off build from calling a route the API doesn't register.
  const me = useMe(SOCIAL_ENABLED && Boolean(user) && !loading);

  // The brand logo goes to the landing page for everyone (CF-574). The
  // library is the first nav item, one click away.
  const homeHref = "/";

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");

  const isDesktop = useIsDesktopLayout();

  // Crossing into the desktop layout ends the drawer, rather than leaving it
  // open behind a CSS-pinned column. Without this, rotating a tablet to
  // landscape and back re-presents the drawer — and re-runs the focus effect
  // below, stealing focus — with no user action at all. Adjusting state during
  // render is React's documented alternative to an effect for exactly this
  // "reset when an input changes" shape; it re-renders before committing.
  if (open && isDesktop) closeDrawer();

  // Only while it is actually an overlay — the hook's CSS drops the lock by
  // itself above `lg`, where the aside is a column and there is no backdrop.
  useBodyScrollLockBelowLg(open);

  // Everything a drawer covering the page owes the keyboard, now shared with
  // the two modal overlays (CF-227): Escape closes it, focus moves in on open
  // and back to the hamburger on close, and Tab stays inside rather than
  // walking into the page behind the backdrop. None of it applies from `lg`,
  // where the aside is an ordinary column in the page.
  //
  // The hook restores focus to whatever held it when the trap engaged, which
  // is unreliable on WebKit, so this drawer passes its trigger explicitly. The
  // display:none guard it needed when crossing into the desktop layout now
  // lives in restoreFocusTo.
  useFocusTrap(asideRef, open && !isDesktop, {
    initialFocus: () => closeRef.current,
    // Explicit rather than relying on the captured activeElement: WebKit does
    // not focus a button on click or tap, and this drawer only exists below
    // `lg` — iOS Safari is its primary environment. The capture would be
    // <body> there, so CF-60's restore-to-the-hamburger would quietly stop
    // working on the one platform it was written for.
    restoreFocusRef: triggerRef,
    // One Escape closes one thing: the account menu first when it is open.
    onEscape: accountOpen ? closeAccount : closeDrawer,
  });

  return (
    <>
      {/* Mobile top bar — the only chrome visible until the drawer is opened.
          <main> reserves its 52px with padding, so it never covers content. */}
      <header className="fixed inset-x-0 top-0 z-20 flex h-[52px] items-center gap-1 border-b border-border bg-background px-2 lg:hidden">
        <button
          onClick={() => setOpen(true)}
          aria-label="Open navigation"
          aria-expanded={open}
          aria-controls="app-sidebar"
          ref={triggerRef}
          className="flex h-11 w-11 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-foreground focus-ring"
        >
          <Menu size={18} />
        </button>
        <Link href={homeHref} className="group flex items-center gap-2.5">
          <BrandMark />
        </Link>
      </header>

      {/* Backdrop — tap anywhere off the drawer to dismiss it */}
      {open && (
        <div
          onClick={closeDrawer}
          aria-hidden
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
        />
      )}

      {/* `inert` when it is a closed overlay: translating it off-screen leaves
          every link in the tab order and in the accessibility tree, so a
          keyboard or screen-reader user walks through a drawer they cannot
          see. It must not be inert once it is the desktop column, which is
          why this one thing needs the breakpoint in JS.

          The dialog semantics are conditional for the same reason, and on
          `open` as well. While it is presented as an overlay it is a modal
          dialog, and `aria-modal` is what keeps a screen reader's swipe
          navigation inside it — the Tab trap only constrains the keyboard, so
          without this a VoiceOver user swipes straight into the page behind
          the backdrop. Closed, or as the desktop column, it is ordinary page
          furniture and goes back to being a plain complementary landmark.
          `inert` already hides the closed drawer from the a11y tree, but
          `aria-modal` left on an element that is NOT currently a modal is
          handled inconsistently across assistive tech, so it should not be
          sitting there at all.

          That is a narrower claim than it used to make, and the distinction
          matters because the two modals rely on the opposite half of it. This
          is about a STALE `aria-modal` on the closed drawer, not about whether
          the attribute works while the dialog is genuinely open. What is true
          in both places is that `aria-modal` is honoured by convention and its
          support is uneven — none of the three overlays marks the page behind
          them `inert`, which is what CF-227's card actually asked for and what
          would cover this without relying on convention. CF-285 (#333). */}
      <aside
        ref={asideRef}
        id="app-sidebar"
        inert={!open && !isDesktop}
        role={open && !isDesktop ? "dialog" : undefined}
        aria-modal={open && !isDesktop ? true : undefined}
        aria-label="Main navigation"
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-[264px] max-w-[82vw] flex-col bg-background border-r border-border",
          "transition-transform duration-200 ease-out lg:w-[220px] lg:max-w-none lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        {/* Logo */}
        <div className="flex h-[52px] shrink-0 items-center border-b border-border">
          <Link href={homeHref} onClick={closeOnNavigate} className="group flex min-w-0 flex-1 items-center gap-2.5 px-4">
            <BrandMark />
          </Link>
          <button
            ref={closeRef}
            onClick={closeDrawer}
            aria-label="Close navigation"
            className="mr-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-foreground focus-ring lg:hidden"
          >
            <X size={16} />
          </button>
        </div>

        {user && (
          <div className="shrink-0 px-3 pt-4">
            {/* The product's main action, so it is a button above the nav and
                not a third link in it. On /upload itself it steps back to a
                tint: the page's own submit is the primary there. */}
            <Link
              href="/upload"
              onClick={closeOnNavigate}
              aria-current={isActive("/upload") ? "page" : undefined}
              className={cn(
                "flex h-11 items-center justify-center gap-2 rounded-md text-sm font-medium focus-ring lg:h-10",
                "transition-[background-color,scale] duration-150 motion-safe:active:scale-[0.98]",
                isActive("/upload")
                  ? "bg-brand-dim text-brand"
                  : "bg-brand text-on-brand hover:bg-brand-light"
              )}
            >
              <Upload size={16} strokeWidth={1.75} className="shrink-0" />
              Upload
            </Link>
          </div>
        )}

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {user && (
            <>
              <ul className="space-y-1">
                {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
                  const active = isActive(href);
                  const highlighted = active && !onRecentGame;
                  return (
                    <li key={href}>
                      <Link
                        href={href}
                        onClick={closeOnNavigate}
                        // "true" on a game's own page: Library is the section
                        // you are in, not the page you are on.
                        aria-current={pathname === href ? "page" : active || undefined}
                        className={cn(
                          "group relative flex h-11 items-center gap-3 rounded-md px-3 text-sm focus-ring lg:h-9",
                          "transition-colors duration-150 active:bg-surface-high",
                          active ? "font-medium text-foreground" : "text-muted hover:text-foreground",
                          highlighted ? "bg-surface-high" : "hover:bg-surface"
                        )}
                      >
                        {highlighted && <CurrentBar />}
                        <Icon
                          size={16}
                          strokeWidth={1.75}
                          className={cn("shrink-0", active && "text-brand")}
                        />
                        {label}
                      </Link>
                    </li>
                  );
                })}
              </ul>

              {/* Last in the scroller, so the list arriving moves nothing. */}
              {recentGames.length > 0 && (
                <section aria-labelledby="recent-games" className="mt-6">
                  <h2 id="recent-games" className="px-3 pb-2 text-xs font-medium text-muted">
                    Recent games
                  </h2>
                  <ul>
                    {recentGames.map((game) => {
                      const href = `/games/${game.id}`;
                      const current = pathname === href;
                      return (
                        <li key={game.id}>
                          <Link
                            href={href}
                            onClick={closeOnNavigate}
                            aria-current={current ? "page" : undefined}
                            title={game.title}
                            className={cn(
                              "group relative block rounded-md px-3 py-2 focus-ring",
                              "transition-colors duration-150 active:bg-surface-high",
                              current ? "bg-surface-high" : "hover:bg-surface"
                            )}
                          >
                            {current && <CurrentBar />}
                            <span
                              className={cn(
                                "block truncate text-sm",
                                current
                                  ? "font-medium text-foreground"
                                  : "text-muted group-hover:text-foreground"
                              )}
                            >
                              {game.title}
                            </span>
                            {/* No processing status: this list can be older
                                than the page beside it (see useKnownGames). */}
                            <span className="block truncate text-xs tabular-nums text-muted">
                              {recentDate(game.created_at)}
                              {game.is_sample && " · Demo"}
                              {game.status === "ready" && game.clip_count != null &&
                                ` · ${game.clip_count} clip${game.clip_count === 1 ? "" : "s"}`}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </>
          )}

          {!user && !loading && (
            <div className="space-y-0.5 pt-1">
              <Link
                href="/login"
                onClick={closeOnNavigate}
                className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-[13px] text-muted hover:bg-surface hover:text-foreground transition-all duration-150 lg:py-[7px]"
              >
                Log in
              </Link>
              <Link
                href="/signup"
                onClick={closeOnNavigate}
                className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-[13px] text-muted hover:bg-surface hover:text-foreground transition-all duration-150 lg:py-[7px]"
              >
                Sign up
              </Link>
            </div>
          )}
        </nav>

        {/* Footer */}
        <div className="shrink-0 border-t border-border p-2">
          {user ? (
            <AccountMenu
              user={user}
              me={me}
              open={accountOpen}
              onOpenChange={setAccountOpen}
              onClose={closeAccount}
              onNavigate={closeOnNavigate}
              triggerRef={accountTriggerRef}
              ownsEscape={isDesktop}
            />
          ) : (
            <button
              onClick={toggle}
              className="flex h-11 w-full items-center gap-3 rounded-md px-3 text-sm text-muted transition-colors duration-150 hover:bg-surface hover:text-foreground focus-ring lg:h-9"
            >
              {theme === "dark" ? <Sun size={16} strokeWidth={1.75} /> : <Moon size={16} strokeWidth={1.75} />}
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
