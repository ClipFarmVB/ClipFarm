"use client";

import { useLayoutEffect } from "react";
import { Sidebar } from "@/components/Sidebar";
import { TopBar } from "@/components/TopBar";
import { useAuth } from "@/contexts/AuthContext";
import { SIGNED_IN_CLASS } from "@/lib/authHint";

/**
 * The sidebar when signed in, the top bar when not (CF-73).
 *
 * Until the session resolves both are mounted and `html.signed-in`, set before
 * first paint by the script in lib/authHint.ts, hides one. `display: none` also
 * takes it out of the tab order and the accessibility tree. Once resolved the
 * class follows the real answer, in a layout effect so that it, the page offset
 * that hangs off it and the swap of components all land in the same paint.
 */
export function SiteNav() {
  const { user, loading } = useAuth();
  const signedIn = Boolean(user);

  useLayoutEffect(() => {
    if (!loading) document.documentElement.classList.toggle(SIGNED_IN_CLASS, signedIn);
  }, [loading, signedIn]);

  return (
    <>
      {(loading || signedIn) && (
        <div className="signed-out:hidden">
          <Sidebar />
        </div>
      )}
      {(loading || !signedIn) && (
        <div className="signed-in:hidden">
          <TopBar />
        </div>
      )}
    </>
  );
}
