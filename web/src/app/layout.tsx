import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ClaimHandleBanner } from "@/components/ClaimHandleBanner";
import { SiteNav } from "@/components/SiteNav";
import { UploadStatus } from "@/components/UploadStatus";
import { AuthProvider } from "@/contexts/AuthContext";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { AUTH_HINT_SCRIPT } from "@/lib/authHint";
import { SOCIAL_ENABLED } from "@/lib/features";

export const metadata: Metadata = {
  title: "ClipFarm — Volleyball Highlights",
  description: "Automatically clip and organize volleyball highlights from game footage.",
};

// Explicit rather than relying on Next's default: the drawer and the clip
// player are sized against the visual viewport, so a zoomed-out initial scale
// would render the whole app at the wrong size on a phone.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the anti-flash script mutates className before
    // React hydrates, so SSR and client class lists intentionally differ.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Anti-flash: apply theme class synchronously before first paint,
            skip the backdrop's hex intro if this visit has seen it (HexIntro),
            and guess which navigation to show (authHint). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('cf-theme');document.documentElement.classList.toggle('dark',t!=='light')}catch(e){}try{if(sessionStorage.getItem('cf-hex-intro'))document.documentElement.classList.add('hex-intro-seen')}catch(e){}${AUTH_HINT_SCRIPT}})()`,
          }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:ital,opsz,wght@0,14..32,100..900;1,14..32,100..900&family=Archivo:wdth,wght@75,600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <ThemeProvider>
          <AuthProvider>
            <SiteNav />
            {/* pt clears the fixed bar both navigations have below lg, and the
                signed-out one keeps from lg up; signed in, the sidebar is a
                permanent column there instead. `relative` so a page backdrop
                (MoltenBackdrop) can fill the whole document. */}
            <main className="relative min-h-screen pt-[52px] signed-in:lg:ml-[220px] signed-in:lg:pt-0 signed-out:lg:pt-16">
              <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
                {/* Mounted on every page, so gating it here is also what keeps
                    /users/me from being requested at all when social is off. */}
                {SOCIAL_ENABLED && <ClaimHandleBanner />}
                {/* The upload in flight, on every page but /upload (CF-70).
                    Renders nothing when there is none. */}
                <UploadStatus />
                {children}
              </div>
            </main>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
