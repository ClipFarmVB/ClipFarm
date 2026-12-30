"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { ChevronsUpDown, LogOut, Moon, Sun, UserRound } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import type { Me } from "@/lib/api";
import { SOCIAL_ENABLED } from "@/lib/features";
import { clearMe, needsHandle } from "@/lib/useMe";

const ITEM =
  "flex h-11 w-full items-center gap-3 rounded-md px-3 text-sm text-foreground " +
  "transition-colors duration-150 hover:bg-surface-hover focus-ring lg:h-9";

interface AccountMenuProps {
  user: { email?: string };
  me: Me | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Close and hand focus back to the trigger. */
  onClose: () => void;
  onNavigate: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  /** False in the drawer, whose focus trap already handles Escape. */
  ownsEscape: boolean;
}

/**
 * The account row at the foot of the sidebar, and the menu it opens: profile
 * (with social on), theme, sign out.
 *
 * A disclosure rather than an ARIA `menu`: the contents are an ordinary link
 * and buttons, reached with Tab, and the panel follows its trigger in the DOM
 * so Tab from the open trigger goes straight into it.
 */
export function AccountMenu({
  user,
  me,
  open,
  onOpenChange,
  onClose,
  onNavigate,
  triggerRef,
  ownsEscape,
}: AccountMenuProps) {
  const { signOut } = useAuth();
  const { theme, toggle } = useTheme();
  const rootRef = useRef<HTMLDivElement>(null);
  // A generated handle is not published — /users/{handle} 404s until it's
  // claimed — so linking to it would send the user to a "Profile not found" page.
  // needsHandle() is the same predicate the banner and the API use.
  const hasPublicProfile = Boolean(me?.username) && !needsHandle(me);
  const name = hasPublicProfile ? `@${me!.username}` : user.email;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onOpenChange(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (ownsEscape && e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, ownsEscape, onOpenChange, onClose]);

  return (
    <div
      ref={rootRef}
      className="relative"
      // Tabbing out closes it. A null relatedTarget is a click on something
      // unfocusable (or WebKit, which does not focus buttons): the pointer
      // handler above decides those.
      onBlur={(e) => {
        if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) {
          onOpenChange(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-controls={open ? "account-menu" : undefined}
        aria-label={`Account, ${name ?? "signed in"}`}
        className="flex h-12 w-full items-center gap-3 rounded-md px-2 text-left transition-colors duration-150 hover:bg-surface focus-ring aria-expanded:bg-surface-high"
      >
        <Avatar src={me?.avatar_url} initial={(hasPublicProfile ? me!.username! : user.email)?.[0]} />
        <span className="min-w-0 flex-1 truncate text-sm text-foreground">{name}</span>
        <ChevronsUpDown size={16} strokeWidth={1.75} className="shrink-0 text-muted" />
      </button>

      {/* Unmounted when closed, not `hidden`: the drawer's focus trap counts
          every button in the DOM, so hidden ones after the trigger would make
          it think Tab had somewhere left to go and let focus out behind it. */}
      {open && (
        <div
          id="account-menu"
          className="absolute inset-x-0 bottom-full mb-2 rounded-lg bg-surface-high p-1 shadow-xl"
        >
          {/* In full: the trigger truncates it, and with a handle never shows it. */}
          {user.email && (
            <p className="px-3 py-2 text-xs text-muted [overflow-wrap:anywhere]">
              {user.email.split("@")[0]}
              <wbr />
              {user.email.slice(user.email.split("@")[0].length)}
            </p>
          )}
          {/* The entry point to your profile (CF-107): the public page once a
              handle exists, the claim form until then. */}
          {SOCIAL_ENABLED && (
            <Link
              href={hasPublicProfile ? `/u/${me!.username}` : "/settings/profile"}
              onClick={onNavigate}
              className={ITEM}
            >
              <ItemIcon><UserRound size={16} strokeWidth={1.75} /></ItemIcon>
              {hasPublicProfile ? "View profile" : "Set up profile"}
            </Link>
          )}
          <button type="button" onClick={toggle} className={ITEM}>
            <ItemIcon>
              {theme === "dark" ? <Sun size={16} strokeWidth={1.75} /> : <Moon size={16} strokeWidth={1.75} />}
            </ItemIcon>
            {theme === "dark" ? "Light mode" : "Dark mode"}
          </button>
          <button
            type="button"
            onClick={() => {
              // Drop the cached profile first so the next user never sees
              // the previous one's handle/avatar in the chrome. AuthContext
              // now clears it too, on any identity change, so this call is
              // redundant on the sign-out path — kept because it lands
              // before the `signOut()` round trip rather than after it, and
              // clearMe is idempotent.
              //
              // The games cache is deliberately *not* cleared here as
              // well, and the asymmetry with clearMe above is the point.
              // It is cleared in AuthContext when the signed-in identity
              // changes, which is strictly after the token is revoked.
              // Clearing it in this handler would run while the old access
              // token is still valid, and `fetchGames` re-requests on a lost
              // generation race — that retry would return the outgoing
              // user's rows and write them into the cache we had just
              // emptied, reinstating CF-299 from inside its own fix.
              // `clearMe` has no such hazard because `useMe` never retries.
              clearMe();
              void signOut();
            }}
            className={ITEM}
          >
            <ItemIcon><LogOut size={16} strokeWidth={1.75} /></ItemIcon>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function ItemIcon({ children }: { children: ReactNode }) {
  return <span className="shrink-0 text-muted">{children}</span>;
}

function Avatar({ src, initial }: { src?: string | null; initial?: string }) {
  if (src) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element -- the R2
         host isn't in next.config images.remotePatterns */
      <img src={src} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
    );
  }
  return (
    <span
      aria-hidden
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-dim text-xs font-semibold uppercase text-brand"
    >
      {initial ?? "?"}
    </span>
  );
}
