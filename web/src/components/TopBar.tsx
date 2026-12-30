"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Moon, Sun } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { useTheme } from "@/contexts/ThemeContext";
import { cn } from "@/lib/utils";

/**
 * Navigation for signed-out visitors (CF-73). Everything fits at 320px, so
 * there is no drawer. <main> reserves its height with padding.
 */
export function TopBar() {
  const pathname = usePathname();
  const { theme, toggle } = useTheme();
  const onLogin = pathname === "/login";
  const onSignup = pathname === "/signup";

  return (
    <header className="fixed inset-x-0 top-0 z-20 border-b border-border bg-background">
      {/* The page's own wrapper, so the mark lines up with the content. */}
      <nav
        aria-label="Main navigation"
        className="mx-auto flex h-[52px] max-w-5xl items-center gap-1 px-4 sm:gap-2 sm:px-6 lg:h-16 lg:px-8"
      >
        <Link href="/" className="group mr-auto flex h-11 items-center gap-2.5 rounded-md focus-ring">
          <BrandMark />
        </Link>
        <button
          type="button"
          onClick={toggle}
          aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-150 hover:bg-surface hover:text-foreground focus-ring lg:h-10 lg:w-10"
        >
          {theme === "dark" ? <Sun size={16} strokeWidth={1.75} /> : <Moon size={16} strokeWidth={1.75} />}
        </button>
        <Link
          href="/login"
          aria-current={onLogin ? "page" : undefined}
          className={cn(
            "flex h-11 shrink-0 items-center rounded-md px-3 text-sm font-medium focus-ring lg:h-10",
            "transition-colors duration-150 hover:bg-surface hover:text-foreground",
            onLogin ? "text-foreground" : "text-muted"
          )}
        >
          Log in
        </Link>
        {/* On /signup it steps back to a tint: the form's submit is the
            primary there, as the sidebar's Upload does on /upload. */}
        <Link
          href="/signup"
          aria-current={onSignup ? "page" : undefined}
          className={cn(
            "flex h-11 shrink-0 items-center rounded-md px-4 text-sm font-medium focus-ring lg:h-10",
            "transition-[background-color,scale] duration-150 motion-safe:active:scale-[0.98]",
            onSignup ? "bg-brand-dim text-brand" : "bg-brand text-on-brand hover:bg-brand-light"
          )}
        >
          Sign up
        </Link>
      </nav>
    </header>
  );
}
