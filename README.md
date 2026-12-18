# ClipFarm

ClipFarm turns raw volleyball game footage into a filterable feed of highlight clips.
Upload a full-game VOD → the pipeline tracks the ball to find rallies → scores each
rally for "highlight-worthiness" (crowd reaction + rally shape) → cuts the survivors
into clips, tagged by action type and (eventually) player. The result is a per-player,
score-sortable clip library instead of a 30-minute video nobody rewatches.

This document is the entry point for both humans onboarding and AI agents contributing.
It should be enough to understand how the system fits together and where to make a change.

---

## Tech Stack

| Layer | Stack |
|---|---|
| **web/** | Next.js 16 (App Router, Turbopack) · React · Tailwind CSS v4 · TypeScript |
| **api/** | FastAPI (Python 3.11) · SQLAlchemy 2 (async) · Alembic · Pydantic v2 |
| **ml/** | Roboflow `inference` (RF-DETR ball model) · YOLOv8-pose (ultralytics) — both on Modal GPU · OpenCV · FFmpeg · CLIP (optional) |
| **Jobs** | Celery + Redis (broker + result backend) |
| **Data** | Supabase Postgres (RLS on all tables) · Supabase Auth (JWKS JWT) |
| **Storage** | Cloudflare R2 (S3-compatible, via boto3) — raw uploads, clips, thumbnails, ball-position cache |
| **GPU** | Modal (serverless T4) for ball tracking **and** pose; the deployed image ships no torch, so local CPU is a development path only |
| **Dev** | Docker Compose (the standard path) |

---

## Architecture & Flow

A game is uploaded **straight from the browser to R2** with a presigned URL, and a
Celery task processes it end to end. The heavy, occlusion-proof primary path is
**ball tracking**, not pose.

```
Browser (web/, Next.js)
    │  1. POST /games/uploads  ───►  FastAPI: validate type + size, presign
    │  2. PUT video ──────────────►  R2: raw/{game_id}.mp4   (api not involved)
    │  3. POST /games/{id}/uploads/complete
    ▼
FastAPI (api/)  ──►  HEAD the object, then enqueue process_game
    │
    ▼
Celery worker  ──  process_game_task()  (api/app/workers/tasks.py)
    │
    ├─ 0. Download video + extract audio energy envelope (reused by stages 2 & 4)
    │
    ├─ 1. BALL TRACKING → rally windows            (ml/pipeline/ball.py)
    │     ├─ track_ball()  ← Modal GPU (T4) if configured, else local CPU
    │     │                  R2-cached by video MD5 + model + sample rate + tracking version
    │     ├─ find_contacts()      ← ballistic-residual contact detection
    │     └─ contacts_to_rallies()← group contacts into clip windows
    │
    ├─ 2. HIGHLIGHT SCORING → gate                 (ml/pipeline/score.py, audio.py)
    │     ├─ score_cheers()   ← post-rally crowd reaction (audio)
    │     ├─ score_highlights ← cheer + rally shape (+ optional CLIP)
    │     └─ drop rallies below highlight_score_threshold (0.50)
    │
    ├─ 3. POSE REFINEMENT (survivors only)         (ml/pipeline/detect.py)
    │     └─ classify_within_windows() ← YOLOv8-pose (Modal GPU) overrides action label if more confident
    │
    ├─ 4. Audio confidence weighting               (ml/pipeline/audio.py)
    │
    └─ 5. Cut clips → upload → persist             (ml/pipeline/clip.py, _sync_db.py)
          └─ FFmpeg per clip → R2: clips/, thumbs/ → Clip rows in Postgres
```

If `ROBOFLOW_API_KEY` is unset or ball tracking fails entirely, the pipeline falls back
to a pose-first full-video scan (`ml/pipeline/detect.py::run_detection`) — the rare path.
It runs on Modal GPU too (`ml/modal_pose.py`), since scanning a whole video is the most
expensive thing the pipeline can do.

---

## Repository Layout

```
web/                       Next.js frontend
  src/app/                 routes: /, /login, /signup, /games, /games/[id], /collections, /upload
  src/lib/api.ts           API client (clips support min_score + sort=score)
  src/components/          UploadZone, ClipCard, ClipModal, Sidebar, ui/
  AGENTS.md                ⚠ read before touching web — this Next.js has breaking changes vs training data

api/app/
  main.py                  FastAPI app + router wiring + CORS
  config.py                ALL settings (env-driven). Start here to see every knob.
  auth.py                  Supabase JWKS JWT verification (FastAPI dependency + middleware)
  database.py              async SQLAlchemy engine/session
  models/                  User, Team, Player, Game, Clip, Collection, Correction, DeadTime{Run,Clip}
  routers/                 games, clips, players, collections, dead_time
  schemas/                 Pydantic request/response models
  services/storage.py      R2/S3 helpers (upload, download, presign, delete, key builders)
  workers/
    tasks.py               Celery pipeline — process_game_task is the spine of the app
    _sync_db.py            sync DB helpers for Celery (no asyncio loop inside tasks)
    celery_app.py          Celery config
  alembic/                 migrations

ml/pipeline/
  ball.py                  ball tracking + ballistic contact detection + rally grouping  ← core detection
  audio.py                 audio energy envelope + post-rally cheer scoring
  score.py                 highlight scorer (cheer + rally shape + optional CLIP)
  detect.py                YOLOv8-pose classification (refinement + fallback scan)
  clip.py                  FFmpeg clip + thumbnail cutting
  verify.py                CLIP zero-shot action scoring (optional, GPU-friendly)
  ocr.py                   jersey-number OCR (exists, NOT yet wired into the pipeline)
ml/modal_app.py            Modal GPU deployment of track_ball (deploy: modal deploy ml/modal_app.py)
ml/modal_pose.py           Modal GPU deployment of pose  (deploy: modal deploy ml/modal_pose.py)

Dockerfile.api             image for api + worker (shared)
Dockerfile.web             image for web
docker-compose.yml         db · redis · api · worker · web (+ `eval`, profile-gated)
.hooks/pre-commit          runs the exact CI checks locally
```

---

## The Processing Pipeline (detail)

The whole app is `process_game_task` in `api/app/workers/tasks.py`. Stages:

### 1. Ball tracking → rallies (`ml/pipeline/ball.py`)
The Roboflow RF-DETR ball model runs on sampled frames (~3/sec, fps-aware) to build a
trajectory. Because the raw tracker hops between the game ball, spare balls, and false
positives, the trajectory is **segmented** on implausible motion before anything is read
from it. Gravity is estimated per-video from the coherent segments, and a **contact** is
flagged where the ball's post-velocity deviates from the ballistic (free-flight)
prediction by more than a measured noise floor. Contacts are grouped into rally windows
by time gaps.

- All velocities are **px/second**, so thresholds hold at any source frame rate.
- Ball positions are cached to R2 keyed by `md5(video)`, model, sample rate and
  `ball.TRACKING_CACHE_VERSION`, so re-runs (re-uploads, tuning downstream of tracking) load in
  seconds instead of re-tracking (~28–42 min on CPU). A version bump re-tracks every video.

#### Local, dense alternative (CF-698, not wired in yet)
`ml/pipeline/ball_heatmap.py` runs an open-weight heatmap model (VballNetV4c, MIT,
~1 MB of ONNX) on every frame with onnxruntime. It needs no Modal and costs about 80s
per 12-minute game on an M4. It keeps every ball-like blob with its predicted radius.
`ml/pipeline/ball_arcs.py` links the blobs into tracklets, splits them into free-flight
arcs, reads gravity from them as the video's pixel-to-metre scale, and finds the camera's
own court on a top-down map built from ball size. The weights are never committed:
`python -m ml.pipeline.ball_heatmap fetch` downloads the pinned file into `ml/models/`
(gitignored) and checks its sha256.

### 2. Highlight scoring → gate (`ml/pipeline/score.py`, `audio.py`)
Each rally gets a `highlight_score` (0–1) from **cheer** (crowd/bench reaction in the
audio window after the last contact, normalized to the video's p99) plus **rally shape**
(contact count, duration, max ball speed, sharp direction changes, floor bounce). Rallies
below `highlight_score_threshold` (0.50) are dropped here — this is the precision gate, so
pose and clip-cutting only run on rallies worth keeping.

`highlight_mode="plays"` (CF-700, off by default) replaces this stage. It reads the local
dense track instead (`ml/pipeline/plays.py`, sharing `condense_mode="arcs"`'s track) and keeps
a rally only for the play in it: kills and big spikes, then stuff blocks and aces, then
defence. Its clips are framed on the arc rallies and run to the end of the point. Pose
refinement is skipped for these clips, because the label comes from the flights. Any
failure falls back to this stage. How it was checked, and how far that goes, is in
`ml/eval/README.md` → *Play highlights*.

### 3. Pose refinement (`ml/pipeline/detect.py`)
YOLOv8-pose runs **only inside surviving rally windows** and overrides the
trajectory-derived action label when it is more confident.

### 4–5. Weighting + cutting (`ml/pipeline/clip.py`, `_sync_db.py`)
Audio adjusts label confidence, then FFmpeg cuts each clip + thumbnail, uploads to R2, and
writes `Clip` rows. Re-running a game clears its prior clips first (idempotent).

---

## Key Concepts (read these before changing detection)

- **Primary path is ball tracking, not pose.** Pose is a refinement + rare fallback. The
  ball model finds *where the action is*; pose only labels *what kind* within those windows.
- **Contacts are ballistic residuals, not angle/speed thresholds.** At coarse sampling,
  gravity alone bends the trajectory enough to fool a raw angle threshold. Detection
  measures deviation from predicted free-flight instead. See the tuned constants at the top
  of `ball.py`.
- **Cheer is the strongest highlight signal but it is court-blind.** A loud reaction to a
  *failure* (net serve on set point) or a *neighboring court* scores just as high. Ranking
  quality and multi-court false positives are known open problems (see backlog).
- **The ball cache is content-addressed.** Re-uploading the same file is nearly free.
  Changing the model or sample rate invalidates it automatically (both are in the key).
  A change to how tracking works does not: it needs a `ball.TRACKING_CACHE_VERSION` bump.
- **Model weights live on Modal, not here** (CF-164). The worker used to mount a
  `model_cache` volume so RF-DETR/YOLO weights survived a container recreate; now no
  weights are loaded in this image at all. Pose weights are baked into the
  `clipfarm-pose` image; the ball model still uses the `clipfarm-model-cache` Modal
  Volume, which is what that caching lesson (CF-40) applies to today.

---

## Local Development

Docker Compose is the standard path — it runs the whole stack (db, redis, api, worker, web).

```bash
# 1. Fill credentials
cp .env.docker.example .env.docker      # then edit: R2, Supabase, Roboflow, (optional) Modal

# 2. Bring it up
docker compose --env-file .env.docker up --build
#   web  → http://localhost:3000
#   api  → http://localhost:8000  (docs at /docs)

# 3. Enable the pre-commit hook (runs most of what CI runs; api/tests too,
#    once the dev install under "Tests" below is done)
git config core.hooksPath .hooks
#    The hook must be executable or git skips it; the only sign is a
#    "hook was ignored because it's not set as executable" hint (silenced if
#    advice.ignoredHook is false). git tracks it as 100755, so a clone gets
#    the bit; a copy not made by git may need: chmod +x .hooks/pre-commit
#    Git for Windows runs hooks by their #! line and ignores the bit.
```

Tests:

```bash
# Installs, once per worktree. The pip line supplies pytest for BOTH suites
# below — it is pinned in api/requirements-dev.txt and not in requirements.txt.
# Use Python 3.11: numpy 1.26.4 (pinned to match the image) has no wheel for
# 3.12+, so on a newer interpreter pip tries to build it and the whole install
# fails in compiler output. See the note at the top of requirements-dev.txt.
npm ci                                   # at the repo root
python -m pip install -r api/requirements-dev.txt   # runtime + test-only deps

npm run test --workspace=web             # vitest, ~1s
npm run test:watch --workspace=web       # same suite, watch mode
python -m pytest ml/tests/               # ml eval metrics + dead-time
cd api && python -m pytest tests/        # api (CI and the hook run this too,
                                         # once requirements-dev is installed;
                                         # ~12s, the hook's slowest step —
                                         # CLIPFARM_SKIP_API_TESTS=1 opts out)
```

If a bare `python` is not the right interpreter on your machine, substitute the
one that is throughout that block. On Windows that is `py`: the Microsoft Store
ships `python`/`python3` stubs that resolve on PATH and then refuse to run. On
Debian, Ubuntu and macOS 12.3+ it is `python3` — none of them ships a
`/usr/bin/python` (Debian and Ubuntu unless `python-is-python3` is installed,
macOS not at all since it dropped the system Python 2). That is the more likely
case here, since this block is the first thing a fresh clone runs. Both
substitutes are what the pre-commit hook's interpreter probe walks (CF-259, and
the `python` bullet in `CLAUDE.md`).

It applies to the install line as much as the test lines — pytest has to land in
the interpreter that runs it, which is why that line goes through
`python -m pip` rather than a bare `pip`.

The api suite needs `requirements-dev.txt`, not just `requirements.txt`. Almost
every test guards its imports with `pytest.importorskip` (`sqlalchemy`,
`fastapi`, `celery`, `psycopg2`), so an incomplete install makes them **skip
silently** — the run still reports green while covering less than you think.
`requirements-dev.txt` pulls the runtime deps in via `-r requirements.txt` and
adds the test-only ones, so it is the only install you need. Test-only packages
deliberately stay out of `requirements.txt`, which builds the production image
via `Dockerfile.api`.

The CF-184 advisory-lock tests skip on a second condition: they assert what the
*database* does, so they need a real Postgres. They find one on localhost by
themselves — `docker compose up db` is enough — or take `LOCK_TEST_DATABASE_URL`,
which is what CI sets. Without either they skip, and the tests that actually
demonstrate the per-game lock do not run.

Notes:
- **Default `DATABASE_URL` is the local `db` container** (`.env.docker.example`
  Option A). The api migrates it on boot, so schema work stays on your machine.
- **Shared Supabase (Option B) is a deliberate opt-in.** Pointing at it is still
  the normal way to do general dev/testing — the team logs into the frontend with
  a shared dev account specifically so everyone uploads to and sees the same games
  and clips — but the api will **not** migrate it on boot. `scripts/auto_migrate.py`
  runs `alembic upgrade head` only when `DATABASE_URL` names a local host; against
  the pooler it skips and logs why (CF-189). Before that guard existed, any
  container boot — yours or a teammate's — could silently advance the shared
  schema, which is exactly what caused the 007→008 mismatch.
- **Landing a new migration on Supabase is a deliberate, one-time step**, not a
  side effect of `docker compose up`. When a PR with a new Alembic revision merges,
  one person runs `alembic upgrade head` against Supabase once (point `DATABASE_URL`
  at the pooler, run it, switch back). Don't rely on the next person's container
  boot to do it — it won't happen — coordinate it instead.
- `docker compose restart` does **not** reload env files. To pick up `.env.docker` changes:
  `docker compose up -d --force-recreate <service>`.
- The worker mounts `./api` and `./ml`, so Python changes are picked up on worker restart.
- **The dev worker is capped at production's size** — 2 GB / 1 CPU, tracking
  `plan: standard` in `render.yaml`, with `FFMPEG_THREADS=1` to match (CF-241).
  Unconstrained it could not reproduce CF-224's OOM, because that bug needs the
  gap between the cores a container *advertises* and the CPU it is *allowed*, and
  a dev machine never lies about its own hardware. `memswap_limit` matches, which
  is how you say *no swap* — Docker otherwise grants swap equal to the limit
  again, and Render has none, so the repro would quietly decline to fail. Both
  fields need kernel swap accounting to bind at all; if a 512 MB run refuses to
  OOM, check `docker info` for the "No swap limit support" warning before
  believing it.

  Both directions are sanctioned, and both are a **file** rather than a
  remembered prefix — the same reasoning that gave `eval` its own service:

  ```bash
  docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.repro.yml up worker
  ```
  ```bash
  docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.fast.yml up worker
  ```

  The first reproduces the production OOM — every number in it is load-bearing,
  which is why they are pinned in the file and in `api/tests/`. The second is the
  **fast path for local end-to-end runs**, for when the question is "does the
  pipeline work" and waiting on one core is just waiting. It costs you the
  fidelity the defaults exist for, so no timing or memory claim may come from a
  run like that — those need default limits.

  **Keep `--env-file .env.docker`.** It is what Compose interpolates from.
  Dropping it does not fall back to `.env.docker`: it falls back to `./.env` if
  the repo root has one (gitignored, so yours may differ from everyone else's),
  and to the compiled-in defaults otherwise — so `POSTGRES_HOST_PORT` is ignored
  and the db container fights whatever is already on 5432.

  **One knob set.** `WORKER_MEM_LIMIT` / `WORKER_CPUS` /
  `WORKER_FFMPEG_THREADS` size the worker wherever it is defined — the default
  in `docker-compose.yml`, and the fast overlay, which only moves their
  defaults. You will need them on a smaller machine: `cpus: 4` cannot be created
  on an engine with fewer than four, which Docker reports as `range of CPUs is
  from 0.01 to N.00`. Check `docker info --format '{{.NCPU}}'`, and **lower the
  threads with the CPUs** — 4 x264 threads on 2 CPUs is CF-224's
  oversubscription again:

  ```bash
  WORKER_CPUS=2 WORKER_FFMPEG_THREADS=2 WORKER_MEM_LIMIT=4g docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.fast.yml up worker
  ```

  The repro overlay reads none of them: its numbers *are* the measurement, and a
  resized repro completes, which reads as "already fixed".
  `api/tests/test_dev_prod_parity.py` fails it for reading any variable at all,
  and fails the fast overlay for reading one outside `WORKER_*` — in either
  spelling, `${VAR}` or `$VAR`.

  **Pass them as a prefix.** Compose reads them from the shell, from whatever
  `--env-file` names, *and* from a `./.env` in the repo root if one exists — so
  a value parked anywhere but your command line applies to every run without
  appearing in what you typed.

  Anything CPU-bound and *not* about production's box — the eval harness, the
  tuning scripts — belongs on the `eval` service: same image, no limits, and
  profile-gated so `up` never starts it.
  `docker compose --env-file .env.docker run --rm --no-deps eval python -m ml.eval.harness --help`.
  Nothing in the repo hands it the queue: no `depends_on`, no celery command,
  and no broker URLs, so `run --rm eval celery ...` looks for `localhost:6379` in
  a container with no redis. That is not the same as it being unable to reach
  one — `eval` still loads your `.env.docker`, so a `CELERY_BROKER_URL` set there
  does arrive, and those jobs would then run unconstrained. Don't. To process a
  real game faster, use the fast overlay above. See `ml/eval/README.md`.
- Modal GPU is optional **for the dev stack only**, and the deployed image has no
  torch to fall back to (CF-164) — see `DEPLOY_RENDER.md`. Without `MODAL_TOKEN_*`
  in Docker Compose, ball tracking and pose have no local runtime and the pipeline
  degrades to trajectory-only labels; install `ml/requirements.txt` and run the
  worker outside Docker to exercise the local paths. With both Modal apps deployed
  (`modal deploy ml/modal_app.py && modal deploy ml/modal_pose.py`) + tokens set, it
  runs on a T4 in a few minutes.

---

## Configuration

All settings live in `api/app/config.py` (env-driven, prefixed to match). The most load-bearing:

| Setting | Default | Purpose |
|---|---|---|
| `environment` | `development` | `production` makes the api and worker **refuse to start** when `database_url`, `cors_origins`, the `supabase_*` keys or the `r2_*` credentials are unset (plus `roboflow_api_key` and the `modal_token_*` pair on the worker, checked at worker boot since the api never calls either service), naming the ones that are (CF-172). It also refuses a `cors_origins` that is *set but unusable* — a `*` entry, which with `allow_credentials=True` would let any site make credentialed calls, or an origin that can never match a browser `Origin` header, such as one carrying a trailing slash or a path (CF-235). Both production paths set it for you (`render.yaml`, `docker-compose.prod.yml`); local dev leaves it alone and keeps its zero-config defaults. Not `debug` inverted — `debug` defaults to off, so gating on it would fire on every local run. |
| `highlight_score_threshold` | `0.50` | Rallies below this are dropped before pose/cutting. Env-overridable, no rebuild. |
| `highlight_mode` | `rallies` | `plays` picks highlights by the play in them, from the local dense track (CF-700); see *Highlight scoring* above. |
| `clip_verify_enabled` | `false` | Use CLIP frames in scoring (slow on CPU; enable for GPU). |
| `pose_model` / `pose_imgsz` / `pose_skip_frames` | `yolov8s-pose.pt` / `1280` / `4` | Pose quality vs speed. Sent to the Modal GPU function; the defaults are what production runs since CF-164. |
| `database_url` | — | Supabase Postgres (async). |
| `lock_database_url` | `""` | Connection used *only* for the worker's per-game advisory lock (CF-184). Empty = use `database_url`, which is right for any direct or session-mode connection. Set it when `database_url` is a **transaction**-mode pooler (Supabase port 6543): that mode cannot hold a session-scoped lock, so the worker refuses to process rather than run unprotected. `lock_pooler_ports` (default `6543`) lists the ports refused for that reason — set it if your transaction pooler answers somewhere else. |
| `supabase_url` / `supabase_service_role_key` | — | Auth (JWKS) verification. |
| `r2_*` | — | Cloudflare R2 bucket + credentials. |
| `redis_url` / `celery_*` | redis:6379 | Job queue. Also backs the read limiter below, in the same database — its keys are prefixed `rl:`. |
| `public_posting_enabled` | `false` | Whether an owner may **set** a clip or a post to `public` (CF-109b). It gates the write, not the read: no read consults it, so turning it off withdraws nothing already public — undoing that means narrowing the stored `public` clips and posts. Off by default, and a product decision rather than a stub: `public` puts youth-sports footage in front of signed-out strangers and anything that crawls a link, which is what wants terms of service (CF-75/CF-88) and a report and takedown path (CF-116). `followers` needs no moderation surface, because its audience is approved one by one, but until the follow graph (CF-110) and home feed (CF-111) land it reaches nobody but the owner — so with this off, every tier the API accepts is owner-only in practice. Independent of `social_enabled`: `PATCH /clips/{id}/visibility` is on the clips router, which is mounted either way. Both tiers are built and tested — this decides which the API accepts. `api/app/services/publishing.py` carries the argument. |
| `rate_limit_enabled` | `true` | Per-caller limits on the six anonymous read endpoints (CF-186). A switch, not a knob: the alternative during an incident is a code deploy. Fails **open** — if Redis is unreachable the request is allowed, because this bounds cost and enumeration rate, not access; `services/access.py` decides who may read what and never consults Redis. "Unreachable" covers a Redis that hangs as well as one that refuses: the client carries a one-second socket timeout, so the hang becomes a raise the limiter can fail open on rather than a request blocked until the kernel gives up. |
| `rate_limit_trusted_proxy_hops` | `0` | **Set this to the number of reverse proxies in front of the api, or per-caller limiting silently does not work.** uvicorn only rewrites `request.client` from `X-Forwarded-For` when the peer is in `--forwarded-allow-ips` (default `127.0.0.1`), so behind any proxy every caller looks like the proxy and shares one bucket. `0` is right for a direct `uvicorn`/`docker compose` run; Render sets `1` (`render.yaml`); a VPS with Caddy or nginx in front wants `1` too. |
| `rate_limit_*_per_minute` | 30 / 60 / 120 | Per route group. The two enumerable routes (`/users/{handle}`, `/posts?username=`) key on the **client address even for a signed-in caller** — signup is self-serve, so a per-account bucket is one an attacker mints; the others key on the signed-in caller and fall back to the address. An address is a v4 host or a v6 /64 (an IPv4-mapped address counts as the v4 host it names, since its /64 is all zeroes and would otherwise bucket every mapped caller together). 30 for the handle-keyed routes (`/users/{handle}`, `/posts?username=`), which are the enumerable ones; 60 for `/games/{id}` and its clips, sized for the detail page: its 5-second poll of the game, and one clips request each time its debounced filters settle; 120 for `/clips/{id}/share` and `/posts/{id}`, where traffic is the success case. `/clips/{id}/download` is not in this table — it requires auth instead. |
| `modal_token_id` / `modal_token_secret` | "" | Enables the Modal GPU path for ball tracking *and* pose. |
| `allow_stub_detections` | `false` | Lets the pose-first fallback return **fabricated** clips when no pose runtime is available. Development only — the worker persists what it returns. Kept separate from `debug` on purpose, so a shared dev flag can't grant it. |
| `max_upload_bytes` | 8 GB | Upload size cap. Served to the web app by `GET /games/upload-config` so the advertised limit can't drift from the enforced one. |
| `single_put_max_bytes` / `upload_part_size_bytes` | 100 MiB / 100 MiB | Below the threshold an upload is one presigned PUT; above it, multipart with parts this size. |
| `upload_url_ttl_seconds` | `43200` (12 h) | Lifetime of a presigned upload URL — must cover a whole upload on a slow uplink. |
| `abandoned_upload_hours` | `24` | Upload tickets never completed are swept (row deleted, multipart aborted) on the owner's next presign. |
| `max_upload_duration_seconds` | `14400` (4 h) | Longest single video accepted. Checked at presign against the client-declared length, then again by the worker against the probed one. |
| `quota_window_hours` / `quota_max_games_per_window` / `quota_max_minutes_per_window` | `24` / `5` / `360` | Per-user rolling processing quota (cost guardrail — GPU inference is ~$0.25 per hour of footage). Both caps apply. Counted from the `upload_events` ledger, so deleting a game does not refund a slot. A duration the file size contradicts (missing, `0`, or physically impossible for the byte count) is priced from the size instead of trusted, and settled to the probed value by the worker. `GET /games/upload-config` returns the limits plus the caller's remaining allowance. |
| `raw_upload_retention_days` | `7` | Raw uploads are deleted this many days after upload (`0` = keep forever). Clips outlive the source; trimming a clip needs it, so this is also how long trims stay available. |
| `sample_game_id` | `""` (off) | Optional. The id of a `ready` game copied into every account created after it is set, marked `is_sample`, so a new user's Library is not empty (CF-220, `api/app/services/sample_game.py`). Empty leaves signup exactly as before; a value that is not a UUID, or names a missing or not-ready game or one with no clips, is logged and skipped, and a copy that fails never fails the signup. Existing accounts are not backfilled. **The copies share the source's media**: their clips store the same R2 URLs, so deleting, reprocessing, trimming or re-condensing the source game changes or breaks every copy (a trim re-uploads to `clip_key(gid, cid)` in place — `api/app/workers/tasks.py`). Keep the source on a dedicated internal account that nobody edits. While the setting names it, the api refuses to delete the source game, delete any of its clips, or trim one (409). **To retire a demo game**, point `SAMPLE_GAME_ID` at the new game; the old source must never be deleted or trimmed while copies of it exist, so leave it on the internal account. The guard follows the *current* setting only, so a retired source has no guard in code — keeping it untouched is on whoever operates the account. Copies carry no raw upload or condensed cut, are private, cannot be posted or have their visibility raised (409), write no `Correction` on relabel, and deleting one removes rows only. `/share` and `/download` also return 409 on a copy, but that only stops the app offering a share or download link; it is **not access control**. The owner's `GET /games/{id}/clips` and `GET /collections/{id}/clips` already return the same presigned `clip_url`, which plays for anyone holding it for its hour and can be saved or passed on — so consent for the footage must not assume a copy's owner cannot share or download it. **In production its value lives on `clipfarm-api` in the Render dashboard** (first set there on 2026-10-15) — check there, not here, for whether it is set now; `render.yaml` declares all three `sample_game_*` keys as `sync: false`, so look there for their names. An unset value turns the demo off without a log line. The footage decision — which game, and that it is shown with credit and without separately recorded permission — is recorded on CF-571 (#581). Changing the source to other footage needs the same decision made and recorded again: every new account sees it. |
| `sample_game_title` | `""` | Optional. What the demo copy is called in a new Library. Empty uses `Demo: ` + the source game's title, which is usually an internal name, so set this whenever `SAMPLE_GAME_ID` is set. |
| `sample_game_credit` | `""` | Optional. Credit for the demo footage (e.g. `Footage: <team> — <URL of the original>`), frozen onto each copy when it is made and returned as `sample_credit` for the web to show beside it. Changing it later does not rewrite existing copies. A credit is not a licence to the footage; see CF-571 (#581). |

Secrets go in `.env.docker` (gitignored) for the stack, `api/.env` and `web/.env.local` for
local non-Docker runs. Never commit credentials.

### R2 bucket setup (required for uploads to work)

The browser PUTs video directly to R2, so the bucket must allow it — without these
two settings uploads fail in the browser with an opaque CORS error, no matter how
the api is configured.

**CORS policy** — `ExposeHeaders: ETag` is not optional: multipart completion sends
each part's ETag back to the api, and a cross-origin response header is unreadable
to JavaScript unless it is exposed.

```json
[{
  "AllowedOrigins": ["https://your-web-domain", "http://localhost:3000"],
  "AllowedMethods": ["PUT", "GET", "HEAD"],
  "AllowedHeaders": ["content-type"],
  "ExposeHeaders": ["ETag"],
  "MaxAgeSeconds": 3600
}]
```

**Lifecycle rule** — abort incomplete multipart uploads after ~7 days. The api aborts
on delete and on the abandoned-upload sweep; this is the backstop for uploads neither
path reaches. Parts of an unfinished upload are billed until aborted and are invisible
to a normal object listing.

---

## Data Model

Postgres via SQLAlchemy (`api/app/models/`), RLS enabled on all tables.

| Model | Notes |
|---|---|
| `User` | Supabase-authenticated user (owner of teams/games). |
| `Team` / `Player` | Roster. `Player.team_id` links to a team. (Teams CRUD UI is a backlog item.) |
| `Game` | An uploaded VOD + processing status (`processing` → `ready`/`failed`). |
| `Clip` | A cut highlight: time window, `action_type`, `confidence`, `highlight_score`, R2 URLs, `player_id`. |
| `Collection` | User-curated groupings of clips. |
| `Correction` | User relabel events (written on relabel; readable via `GET /corrections` + CSV `/corrections/export` — training signal). |
| `DeadTimeRun` / `DeadTimeClip` | Separate experimental dead-time detection flow. |
| `UploadEvent` | Append-only quota ledger (CF-91). One row per accepted upload, holding the seconds charged against the per-user window. Deliberately not derived from `Game`: games are hard-deleted, so counting them let a user refund a slot whose GPU cost was already spent. `game_id` is `ON DELETE SET NULL`. |

---

## Conventions & Workflow

We work like a small company: **branches + PRs only, never commit to `main`.**

- **Branch naming**: `category/CF-##-short-description` (lowercase-kebab category).
  Categories in use: `devops`, `ball-detection`, `docs`. `CF-##` is the board card ID.
- **PRs**: use the template (`.github/pull_request_template.md`). One card ≈ one PR. Link
  `CF-##`. Squash on merge.
- **CI** (`.github/workflows/ci.yml`) runs on every PR and is **required to pass** before
  merge (branch protection on `main`): `Web (lint + typecheck)` and `API (ruff + mypy)`.
  The `.hooks/pre-commit` hook runs the exact same checks locally (ruff, mypy, eslint, tsc).
- **Backlog** lives on the `ClipFarmVB` GitHub Project (#1) as `CF-##` cards, each
  backed by an issue titled `CF-## · Description`. Link one from a PR with a bare
  `Closes #<issue>` — `**Board:** CF-##` alone is not parsed by GitHub, so the
  issue stays open and the card never moves.
- **Agent conventions** live in `CLAUDE.md` at the repo root.

---

## Infrastructure & External Services

| Service | Role |
|---|---|
| **Supabase** | Postgres (data) + Auth (JWKS JWT). Free tier **auto-pauses after ~7 days idle** (kept alive by the keepalive workflow — see gotchas). |
| **Cloudflare R2** | Object storage; zero egress cost (important — this is a video app). `ball-cache/` holds cached trajectories. |
| **Roboflow `inference`** | Local RF-DETR ball model `volleyball-ball-tracking-0eo7r/3`. Pinned to `inference==1.3.3`. |
| **Modal** | Serverless T4 GPU for ball tracking. App `clipfarm-ball-tracking`; deploy `modal deploy ml/modal_app.py`. |
| **Redis** | Celery broker + result backend. |
| **Render** | Production hosting for web + api + worker + the Key Value broker, defined as code in `render.yaml`. |

**Deploying:** production is Render — see **[`DEPLOY_RENDER.md`](./DEPLOY_RENDER.md)**
(CF-68) for the Blueprint setup, secrets, domains and the deploy procedure.
[`DEPLOY.md`](./DEPLOY.md) (CF-41) is a separate, optional runbook for self-hosting
the backend on a VPS — an alternative, not the production path.

---

## Known Limitations / Gotchas

- **Supabase free-tier auto-pause**: after ~7 days idle the pooler returns "tenant not
  found" and all processing fails. Unpausing takes ~2 min to propagate. Mitigated by the
  `Supabase keepalive` workflow (`.github/workflows/keepalive.yml`, CF-18), which runs
  `SELECT 1` every 2 days to keep the project active — it needs the `SUPABASE_DB_URL`
  repo secret and only fires from `main`. Note the keepalive only *prevents* a pause; it
  can't *cure* one — if the project is already paused the run just fails red, so unpause
  it manually (Supabase dashboard) and the next scheduled run goes green. The permanent
  fix is upgrading to Supabase Pro (no auto-pause; see CF-68).
- **Multi-court false positives**: footage with several simultaneous games produces junk
  clips from neighboring courts (ball *and* audio). Court-ROI filtering is the top open
  detection task.
- **Scoring ranks poorly even though the gate works**: cheer can't distinguish a great
  rally from a loud non-rally (set-win celebration, funny error). The 0.50 gate is solid;
  ordering within survivors is not. A learned ranker (from user feedback) is the plan.
- **Jersey OCR (`ocr.py`) is not wired in** — every clip's `player_id` is currently null.
- **`inference` must stay pinned** (`==1.3.3`): an unpinned resolver backtracks to a
  version predating RF-DETR support and the ball model silently fails to load.
- **Celery worker runs `--pool=solo`**: one job at a time; a hung transfer blocks the queue
  (mitigated by boto3 socket timeouts). Not horizontally scaled yet.

---

## Where to Look First

- **Understand the app** → this file, then `api/app/workers/tasks.py` (`process_game_task`).
- **Change detection** → `ml/pipeline/ball.py` (constants at top are heavily tuned — read
  the comments before touching).
- **Change scoring** → `ml/pipeline/score.py` + `ml/pipeline/audio.py`.
- **Add an API endpoint** → `api/app/routers/` + wire in `api/app/main.py`.
- **Change the frontend** → `web/` (⚠ read `web/AGENTS.md` first).
- **Every configurable knob** → `api/app/config.py`.

---

## License

ClipFarm is licensed **AGPL-3.0-or-later** — see [`LICENSE`](LICENSE).

    Copyright (C) 2026 Nelson Kang

AGPL is not a preference here, it is an inheritance: `ultralytics` (the pose
model, `ml/modal_pose.py`) is AGPL-3.0, and §13 extends its source-offer
obligation to users interacting with a hosted service over a network. A
permissive license was therefore not ours to grant.

[`docs/licensing.md`](docs/licensing.md) has the reasoning, the full dependency
audit, and the exit path if ClipFarm ever needs a commercial posture.
