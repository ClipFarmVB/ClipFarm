"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, Pencil, Trash2, Upload, X } from "lucide-react";
import { RequireAuth } from "@/components/RequireAuth";
import { Button } from "@/components/ui/Button";
import { GameRowSkeleton } from "@/components/ui/Skeleton";
import { OnboardingPanel } from "@/components/OnboardingPanel";
import { useAuth } from "@/contexts/AuthContext";
import { deleteGame, renameGame, type Game } from "@/lib/api";
import { GameTitle, deleteAction } from "@/components/DemoGame";
import { GamePoster } from "@/components/GamePoster";
import { RallyStrip } from "@/components/ui/RallyStrip";
import { fetchGames, getCachedGames, getInflightGames, updateGamesCache } from "@/lib/gamesCache";
import { STAGE_LABELS } from "@/lib/gameStages";
import { sampleGameIdOf } from "@/lib/onboarding";
import { bestScore, formatLength, newestGame } from "@/lib/rallies";
import { getUploadSnapshot, subscribeUpload, type UploadPhase } from "@/lib/uploadStore";
import { cn } from "@/lib/utils";

const getUploadPhase = (): UploadPhase => getUploadSnapshot().phase;
// Idle on the server, as the store's own hook answers.
const getServerUploadPhase = (): UploadPhase => "idle";

const clipsText = (n: number) => `${n} clip${n === 1 ? "" : "s"}`;

const dateText = (game: Game) =>
  new Date(game.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** The newest finished game, large: what someone opening the Library came for. */
function NewestGame({ game, title, actions }: { game: Game; title: ReactNode; actions: ReactNode }) {
  const marks = game.rally_marks ?? [];
  const best = bestScore(marks);
  const count = game.clip_count ?? marks.length;
  const stats: [string, string][] = [[String(count), count === 1 ? "clip" : "clips"]];
  if (game.original_duration) stats.push([formatLength(game.original_duration), "game length"]);
  if (best != null) stats.push([String(best), "best play"]);
  return (
    <section
      aria-label="Newest game"
      className="group mb-12 grid overflow-hidden rounded-[10px] bg-surface md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
    >
      {/* Out of the tab order: the title and the button already open it. */}
      <Link href={`/games/${game.id}`} tabIndex={-1} aria-hidden className="block">
        <GamePoster game={game} className="md:h-full md:min-h-[270px] md:aspect-auto">
          {best != null && (
            <span className="absolute left-2 top-2 rounded-full bg-rank px-2 font-stat text-[16px] font-semibold leading-6 text-on-rank font-stretch-75%">
              {best}
            </span>
          )}
        </GamePoster>
      </Link>
      <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2>{title}</h2>
            <p className="text-[12px] font-medium leading-4 text-muted">{dateText(game)}</p>
          </div>
          <div className="flex shrink-0">{actions}</div>
        </div>
        <dl className="flex gap-6 sm:gap-8">
          {stats.map(([value, label]) => (
            <div key={label} className="flex flex-col-reverse">
              <dt className="text-[12px] font-medium leading-4 text-muted">{label}</dt>
              <dd className="font-stat text-[32px] font-semibold leading-9 text-foreground tabular-nums font-stretch-75%">
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <RallyStrip marks={marks} duration={game.original_duration} className="h-10" />
        <Link href={`/games/${game.id}`} tabIndex={-1} className="mt-auto self-start">
          <Button>Open game</Button>
        </Link>
      </div>
    </section>
  );
}

function GameRow({ game, title, actions }: { game: Game; title: ReactNode; actions: ReactNode }) {
  return (
    <li className="group -mx-3 flex items-center gap-4 rounded-[10px] p-3 transition-colors hover:bg-surface focus-within:bg-surface">
      <Link href={`/games/${game.id}`} tabIndex={-1} aria-hidden className="shrink-0">
        <GamePoster game={game} className="w-28 rounded-md" />
      </Link>
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-6">
        <div className="min-w-0 flex-1">
          {title}
          <p className="text-[12px] font-medium leading-4 text-muted tabular-nums">
            {dateText(game)}
            {game.status === "ready" && game.clip_count != null && ` · ${clipsText(game.clip_count)}`}
          </p>
        </div>
        <div className="mt-2 sm:mt-0 sm:w-40 sm:shrink-0">
          <RowState game={game} />
        </div>
      </div>
      <div className="flex shrink-0 flex-col sm:flex-row">{actions}</div>
    </li>
  );
}

/** What a row says about its game: its rallies, how far along it is, or that it failed. */
function RowState({ game }: { game: Game }) {
  if (game.status === "ready") {
    return <RallyStrip marks={game.rally_marks ?? []} duration={game.original_duration} />;
  }
  if (game.status === "failed") {
    return <p className="text-[12px] font-medium leading-4 text-danger">Failed</p>;
  }
  if (game.status !== "processing") {
    return (
      <p className="text-[12px] font-medium leading-4 text-muted">
        {game.status === "queued" ? "Queued" : "Uploading"}
      </p>
    );
  }
  const percent = Math.round((game.progress ?? 0) * 100);
  return (
    <>
      <p className="flex justify-between gap-2 text-[12px] font-medium leading-4 text-muted">
        <span className="truncate">{STAGE_LABELS[game.progress_stage ?? ""] ?? "Processing"}</span>
        <span className="tabular-nums">{percent}%</span>
      </p>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface-high">
        <div className="h-full rounded-full bg-brand transition-all duration-500" style={{ width: `${percent}%` }} />
      </div>
    </>
  );
}

function GamesContent() {
  const { user } = useAuth();
  // Initialise from cache for an instant render — no spinner if data is ready.
  const [games, setGames] = useState<Game[]>(() => getCachedGames() ?? []);
  const [loading, setLoading] = useState(() => getCachedGames() === null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);

  function startRename(game: Game) {
    setRenaming(game.id);
    setRenameValue(game.title);
    setTimeout(() => renameInputRef.current?.select(), 0);
  }

  async function commitRename(gameId: string) {
    const trimmed = renameValue.trim();
    setRenaming(null);
    if (!trimmed) return;
    const original = games.find((g) => g.id === gameId)?.title ?? "";
    if (trimmed === original) return;
    try {
      const updated = await renameGame(gameId, trimmed);
      setGames((prev) => {
        const next = prev.map((g) => (g.id === gameId ? { ...g, title: updated.title } : g));
        updateGamesCache(next);
        return next;
      });
    } catch (e) {
      // The comment said "silently revert" and then admitted in the same
      // breath that there is nothing to revert. So the rename simply failed
      // and said nothing (CF-304's class, one file over). `alert`, matching
      // `handleDelete` below.
      alert(e instanceof Error ? e.message : "Could not rename the game.");
    }
  }

  async function handleDelete(game: Game) {
    // The demo game (CF-565) is "removed", with its own confirm: see deleteAction.
    if (!confirm(deleteAction(game).confirm)) return;
    const gameId = game.id;
    setDeleting(gameId);
    try {
      await deleteGame(gameId);
      setGames((prev) => {
        const next = prev.filter((g) => g.id !== gameId);
        updateGamesCache(next);
        return next;
      });
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setDeleting(null);
    }
  }

  // Three loaders write the list: the mount load, the upload's `done` effect
  // and the poll. Each claims a sequence number when it starts and drops its
  // own answer if a later loader has started since (R8-M1): otherwise a slow
  // mount request rejecting after the upload's list was on screen hid that
  // list behind the error card, the mirror order left the card over a list in
  // state, and two requests in flight settled in whichever order the network
  // chose. However the list arrives, it is also the recovery a failed load was
  // waiting for: `loading` and `error` both hide the rows, so left set they
  // kept the error card up with the game in state behind it, under a strip
  // saying it uploaded (R7-M1).
  const loadSeq = useRef(0);
  const show = useCallback((seq: number, data: Game[]) => {
    if (seq !== loadSeq.current) return;
    setGames(data);
    setError(null);
    setLoading(false);
  }, []);
  const fail = useCallback((seq: number, e: unknown) => {
    if (seq !== loadSeq.current) return;
    setError(e instanceof Error ? e.message : "Couldn't load your games.");
    setLoading(false);
  }, []);

  useEffect(() => {
    const cached = getCachedGames();
    const hasActive = (list: Game[]) =>
      list.some((g) => g.status === "processing" || g.status === "queued");

    // If we have fresh data with no active jobs there's nothing to fetch.
    if (cached && !hasActive(cached)) return;

    // Re-use the in-flight prefetch started by AuthContext, or start a new one.
    // fetchGames writes through the cache itself, guarded against a mutation
    // (e.g. upload success) landing while the request is in flight — an
    // unconditional updateGamesCache here would stamp the pre-upload list
    // fresh and hide the new game again (CF-63).
    const seq = ++loadSeq.current;
    const p = getInflightGames() ?? fetchGames();
    p.then((data) => show(seq, data)).catch((e: unknown) => fail(seq, e));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An upload finishing while this page is open (CF-70). The store writes the
  // new game into the cache before it publishes `done`, but nothing above
  // reads the cache again: the effect above ran on mount, and the poll below
  // only arms on a row already in the list. With the redirect gone this is the
  // page the user is most likely on when the upload lands, under a strip that
  // says so — take the row rather than leave the list contradicting it. The
  // new `queued` row then arms the poll.
  //
  // Only on a transition into `done` seen from here, the guard UploadZone's
  // redirect uses. A finished upload stays `done` until it is dismissed, so
  // every Library visit until then mounts into it, and the mount load above
  // already reads the cache the store wrote. Running here as well claimed a
  // newer sequence than that load: on a cold cache it fired a second request
  // whose failure covered the loaded list with the error card, and on a warm
  // one it dropped the mount request's fresher answer (R11-M1).
  //
  // Only the phase is read, so only the phase is subscribed to: a progress
  // publish every few hundred milliseconds would otherwise re-render every row
  // for the length of the upload (R8-N3).
  const uploadPhase = useSyncExternalStore(subscribeUpload, getUploadPhase, getServerUploadPhase);
  const prevUploadPhase = useRef(uploadPhase);
  useEffect(() => {
    const was = prevUploadPhase.current;
    prevUploadPhase.current = uploadPhase;
    if (uploadPhase !== "done") return;
    if (was !== "uploading" && was !== "finalizing") return;
    // Claimed for the warm branch too: the cache the store just wrote is the
    // newest answer there is, and a mount request still out must not replace
    // it when it settles.
    const seq = ++loadSeq.current;
    const cached = getCachedGames();
    if (cached) {
      show(seq, cached);
      return;
    }
    // Cold cache: the row had nowhere to land, so ask for the list, reusing a
    // prefetch already out (the store's write dropped any older one, so what
    // is in flight now postdates the upload). A failure is reported the way
    // the mount load's is — this fetch may be the first the page gets an
    // answer to, and skeletons would otherwise stay up.
    const p = getInflightGames() ?? fetchGames();
    p.then((data) => show(seq, data)).catch((e: unknown) => fail(seq, e));
  }, [uploadPhase, show, fail]);

  // Poll while any game is actively processing
  useEffect(() => {
    const hasActive = games.some((g) => g.status === "processing" || g.status === "queued");
    if (!hasActive) return;
    const interval = setInterval(() => {
      // A tick that fails keeps what is shown; the next one asks again.
      const seq = ++loadSeq.current;
      fetchGames().then((data) => show(seq, data)).catch(() => {});
    }, 10_000);
    return () => clearInterval(interval);
  }, [games, show]);

  const newest = newestGame(games);
  const others = games.filter((g) => g !== newest);

  const titleOf = (game: Game, size: string) =>
    renaming === game.id ? (
      <input
        ref={renameInputRef}
        value={renameValue}
        aria-label="Game title"
        onChange={(e) => setRenameValue(e.target.value)}
        onBlur={() => commitRename(game.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.currentTarget.blur(); }
          if (e.key === "Escape") { setRenaming(null); }
        }}
        className={cn(
          "w-full rounded-md border border-border-strong bg-surface px-1.5 font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-brand",
          size,
        )}
        maxLength={255}
      />
    ) : (
      <Link href={`/games/${game.id}`} className="flex min-w-0 items-center gap-2">
        <GameTitle
          game={game}
          className={cn("font-semibold text-foreground transition-colors hover:text-brand", size)}
        />
      </Link>
    );

  const actionsOf = (game: Game) => {
    const remove = deleteAction(game);
    const button =
      "flex h-8 w-8 items-center justify-center rounded-md text-muted transition-all hover:bg-surface-hover " +
      "hover-reveal opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100";
    return (
      <>
        <button
          onClick={() => startRename(game)}
          className={cn(button, "hover:text-foreground")}
          title="Rename game"
          aria-label={`Rename ${game.title}`}
        >
          <Pencil size={14} />
        </button>
        <button
          onClick={() => handleDelete(game)}
          disabled={deleting === game.id}
          className={cn(button, "hover:text-danger disabled:opacity-30")}
          title={remove.label}
          aria-label={`${remove.label}: ${game.title}`}
        >
          {remove.isDemo ? <X size={14} /> : <Trash2 size={14} />}
        </button>
      </>
    );
  };

  return (
    <div className="fade-up">
      {/* Page header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-[24px] font-semibold leading-8 tracking-tight text-foreground">Library</h1>
          {/* `!error` for the same reason the empty state has it: a failed
              load must not say "No games yet" (CF-304). */}
          {!loading && !error && (
            <p className="mt-0.5 text-[12px] text-muted">
              {games.length === 0
                ? "No games yet"
                : `${games.length} game${games.length !== 1 ? "s" : ""}`}
            </p>
          )}
        </div>
        {/* From lg up the sidebar's Upload is always on screen. */}
        <Link href="/upload" className="lg:hidden">
          <Button variant="secondary">
            <Upload size={14} />
            Upload
          </Button>
        </Link>
      </div>

      {/* The demo game copied in at signup (#220), linked as the worked
          example and kept out of the user's progress. */}
      <OnboardingPanel
        games={games}
        loading={loading}
        error={error}
        userId={user?.id}
        sampleGameId={sampleGameIdOf(games)}
      />

      {/* Error */}
      {error && (
        <div className="flex items-center gap-2 rounded-md border border-red-500/20 bg-red-500/5 px-3 py-2.5 text-[12px] text-red-400 mb-4">
          <AlertCircle size={13} className="shrink-0" />
          {error}
        </div>
      )}

      {/* Loading skeletons */}
      {loading && (
        <div>
          <div className="skeleton mb-12 h-[270px] rounded-[10px]" />
          {[...Array(3)].map((_, i) => (
            <GameRowSkeleton key={i} />
          ))}
        </div>
      )}

      {/* Empty state */}
      {!loading && !error && games.length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-20 text-center">
          <div className="mb-3 h-10 w-10 rounded-full bg-surface-high border border-border flex items-center justify-center">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-subtle">
              <path d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
            </svg>
          </div>
          <p className="text-[13px] font-medium text-foreground">No games yet</p>
          <p className="mt-1 text-[12px] text-muted">Upload game footage to start generating highlights</p>
          <Link href="/upload" className="mt-4">
            <Button size="sm">Upload now</Button>
          </Link>
        </div>
      )}

      {!loading && !error && newest && (
        <NewestGame game={newest} title={titleOf(newest, "text-[20px] leading-7")} actions={actionsOf(newest)} />
      )}

      {!loading && !error && others.length > 0 && (
        <section aria-labelledby={newest ? "other-games" : undefined}>
          {newest && (
            <h2 id="other-games" className="mb-2 text-[16px] font-semibold leading-6 text-foreground">
              Other games
            </h2>
          )}
          <ul className="stagger space-y-1">
            {others.map((game) => (
              <GameRow
                key={game.id}
                game={game}
                title={titleOf(game, "text-[16px] leading-6")}
                actions={actionsOf(game)}
              />
            ))}
          </ul>
        </section>
      )}

      {!loading && !error && games.some((g) => (g.rally_marks?.length ?? 0) > 0) && (
        <p className="mt-8 flex gap-4 text-[12px] font-medium leading-4 text-muted">
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 bg-muted" />Rally</span>
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 bg-rank" />Top play</span>
        </p>
      )}
    </div>
  );
}

export default function GamesPage() {
  const { user } = useAuth();
  // Keyed on the user so an identity change (e.g. another tab signing in as
  // someone else) remounts the Library instead of keeping the previous
  // user's list in state. AuthContext has already cleared the module cache by
  // then, so the remount starts loading. Without this the onboarding panel
  // judged the old list against the new user and wrote their `done`.
  //
  // Signing out also clears the cache, but AuthContext starts no prefetch for
  // a null user and nothing redirects until the next navigation. So with no
  // user the Library renders nothing rather than mounting into an
  // unauthenticated `fetchGames()` whose 401 would fill the page with an error
  // card. The sidebar already offers "Sign in" in that state.
  return (
    <RequireAuth>
      {user && <GamesContent key={user.id} />}
    </RequireAuth>
  );
}
