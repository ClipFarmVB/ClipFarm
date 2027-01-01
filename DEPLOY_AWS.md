# Production on AWS (Lightsail)

Production runs on one AWS Lightsail instance (CF-685), paid from AWS credits.
It replaced Render, where production ran from CF-68 until then; the Render
Blueprint and its runbook were removed in CF-694. The steps below that live
outside the box — Supabase, R2, auth email — were carried over from that
runbook, because they never depended on the host.

## What runs where

| Piece | Where |
|---|---|
| web, api, worker, redis, Caddy (HTTPS) | the box, under Docker Compose |
| Postgres + Auth | Supabase (unchanged) |
| Video, clips, thumbnails | Cloudflare R2 (unchanged) |
| Ball tracking + pose | Modal GPU (unchanged) |
| Errors | Sentry (unchanged) |

The box: `clipfarm-prod-1`, AWS account `196229335312`, region `us-east-2`
(the account's organisation policy allows no other region), bundle `large_3_0`
(2 vCPU, 8 GB RAM, 160 GB SSD, $44/month), Ubuntu 24.04 with 4 GB swap and
unattended security upgrades. Static IP `clipfarm-prod-ip`.

Firewall: 80 and 443 open; 22 open to one admin IP only. If yours changes,
update it in the Lightsail console (Networking tab) or with
`aws lightsail put-instance-public-ports` — that call replaces the whole rule
set, so pass all three rules.

## Layout on the box

```
~/clipfarm/shared/.env.docker     secrets and settings — the only copy on the box; chmod 600
~/clipfarm/releases/<sha>/        one unpacked commit per deploy (five kept)
~/clipfarm/current -> releases/<sha>
```

Compose's project name is fixed (`name: clipfarm`), so Redis data and Caddy's
certificates persist across releases.

## Deploying

From your machine, in a checkout of this repo:

```bash
BOX_HOST=ubuntu@<box ip> scripts/ship-to-box.sh            # origin/main
BOX_HOST=ubuntu@<box ip> scripts/ship-to-box.sh <ref>      # anything else, e.g. to roll back
```

It ships the committed tree with `git archive` (the box holds no GitHub
credentials), then `scripts/deploy-box.sh` on the box builds every image,
runs `alembic upgrade head`, and only then replaces the containers. A failed
build or migration leaves the running site untouched.

**A deploy will not restart the worker under a game** (CF-692). If one is in
flight, `deploy-box.sh` refuses — before building, and again just before it
swaps the containers — and says how many tasks are running. Then:

```bash
DEPLOY_WAIT=1 BOX_HOST=ubuntu@<box ip> scripts/ship-to-box.sh    # wait for the game, then deploy
DEPLOY_FORCE=1 BOX_HOST=ubuntu@<box ip> scripts/ship-to-box.sh   # deploy over it
```

Forcing is safe for the data but slow for the user: the worker gets two
minutes to finish, then the game waits out Redis's visibility timeout (two
hours at least) before it is reprocessed (`task_acks_late`) — see "Forced
deploys kill in-flight jobs" below.

**`NEXT_PUBLIC_*` changes need a deploy**, not a restart — they are compiled
into the web bundle.

**Nothing deploys on merge.** Merging to `main` does not ship; running
`ship-to-box.sh` does. That is deliberate: every deploy runs
`alembic upgrade head` against the production database, and a human starting
it is the gate in place of a staging environment, which does not exist yet
(**CF-152**).

### Forced deploys kill in-flight jobs (and they recover)

A forced deploy (`DEPLOY_FORCE=1`) replaces the worker container, and past its
two-minute `stop_grace_period` (docker-compose.prod.yml) the running task is
killed. Two changes make that survivable rather than something to schedule
around:

- **CF-65a** — `task_acks_late` + `task_reject_on_worker_lost` mean a killed
  task is requeued instead of lost.
- **CF-184** — the per-game lock is a *session-scoped Postgres advisory lock*,
  held on its own connection. The kill closes that connection, Postgres drops
  the lock, and the requeued copy acquires it and runs.

What forcing still costs is **the work in flight**: a requeued game restarts
from the beginning, not from where it was killed. So deploying while a long
match is processing is wasteful, not dangerous.

The requeue is also not instant, and 2h is a floor on the wait, not a ceiling.
Redis has no push-based cancel, so a killed worker's task is restored to the
queue only once it has been unacked for the broker `visibility_timeout`
(`celery_visibility_timeout`, 2h) — and `restore_visible` runs only while a
worker is polling the broker, which a `--pool=solo` worker busy on another game
is not. So a killed game can sit in `processing` for the 2h timeout *plus*
however long the surviving worker spends on other jobs first. This is why the
timeout is kept low rather than raised (CF-192): in the deployed image every
model runs on Modal (CF-164, no local-CPU path), so no job approaches 2h and
there is no worst case to size up for — raising it would only stretch this
recovery window.

**How immediate "released" is.** Stopping the container closes the socket, and
the lock goes within milliseconds. The slow case is a connection *severed*
without a close — host loss or a network partition — where the database only
reaps the backend on its own TCP keepalives. The worker asks for a short
keepalive on its lock connection (~2 min), which applies on a direct
connection; through Supabase's pooler that request is ignored and the bound is
Supabase's own (`tcp_keepalives_idle` = 1800s, so tens of minutes).

> ⚠️ **This depends on `DATABASE_URL` (or `LOCK_DATABASE_URL`) being a
> session-mode connection.** Supabase's transaction-mode pooler (port **6543**)
> can serve consecutive statements from different backends, which cannot hold a
> session-scoped lock. The worker checks after acquiring and **refuses to
> process** rather than run under a lock that does not hold — if worker logs
> show `LockNotSessionScoped`, set `LOCK_DATABASE_URL` to the session-mode
> connection (port **5432**) in `.env.docker`.
>
> Games that hit this are left `queued` (not `failed`, so no quota is spent) with
> the reason on the row, so the backlog to resubmit after the fix is one query:
>
> ```sql
> SELECT id, title FROM games WHERE status = 'queued' AND error_message IS NOT NULL;
> ```

## Settings and secrets

`deploy/env.box.example` lists every key, grouped, with notes. To edit on the
box: `nano ~/clipfarm/shared/.env.docker`, then redeploy. A key the stack
cannot run without stops the deploy with its name.

Backend secrets reach only `api` and `worker`. The web container gets none of
them — its public values are baked in at build.

## Encoding on Modal (CF-691, off by default)

On this 2-vCPU box, encoding is most of a game's processing time: the worker
cuts every clip and condensed-video window one after another. The worker can
instead send that work to Modal, which encodes every segment in parallel
(`ml/modal_encode.py`). It ships **off**, and production encodes on the box
until someone turns it on.

To turn it on:

1. From your machine, with Modal credentials for the ClipFarm workspace:
   `modal deploy ml/modal_encode.py` (app `clipfarm-encode`).
2. On the box, in `~/clipfarm/shared/.env.docker`:
   `MODAL_ENCODE_ENABLED=true`. The worker already has `MODAL_TOKEN_ID` and
   `MODAL_TOKEN_SECRET` for ball tracking.
3. Redeploy (see Deploying above).

To turn it off, set it back to `false` and redeploy. Leaving the Modal app
deployed costs nothing while it is idle.

With it on, a clip Modal fails to deliver is cut on the box, and a failed
condensed build is redone on the box. An outage, or a flag turned on before the
deploy, makes a game slower, not wrong.

**`FFMPEG_THREADS`** is set in `docker-compose.prod.yml` itself, not in
`.env.docker`: the worker's value is pinned there (`"4"`, carried over from the
old VPS). It governs encoding on the box, so it still matters with Modal on,
for the fallback. It has no effect on Modal's encodes, which use their own
thread count in `ml/modal_encode.py`. To change it, edit that line and
redeploy.

## Operating it

```bash
ssh -i ~/.ssh/clipfarm-prod.pem ubuntu@<box ip>
cd ~/clipfarm/current
C="docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.prod.yml"
$C ps                       # what is running
$C logs -f --tail=100 api   # or worker, web, caddy
$C restart worker
```

Containers restart on their own after a crash or a reboot. There is no
autoscaling and no second box: if the instance is lost, a new one is set up from
this file and the shared `.env.docker` (keep a copy somewhere safe — it is the
one thing on the box that cannot be rebuilt from the repo).

## Verifying a deploy

1. Open `https://<API_HOST>/healthz` (shallow liveness), expect
   `{"status":"ok"}`. `/health` is the deep check that returns 503 when
   Postgres or Redis is down — the one an external uptime monitor should watch.
2. Load the web domain and sign up (confirm the verification email arrives — if
   it doesn't, custom SMTP below is the first thing to check). **Open that link
   in a different browser than you signed up in** — that is the case the
   token_hash template exists for, and the one that silently regresses if the
   template is ever reset to the default.
3. Upload a video → confirm the worker picks it up (`$C logs -f worker`) and
   clips appear. This exercises api → Redis → worker → R2 → Modal end to end.

   **Use a file over 100 MiB** (`single_put_max_bytes`), and keep the browser's
   network panel open. Since CF-163 the video goes browser → R2 directly, and
   the two paths fail differently: a smaller file is uploaded with one presigned
   PUT that never reads an ETag, so it passes even when the bucket's CORS policy
   is missing `ExposeHeaders: ETag` and every multipart upload is broken.

   What to check: several `PUT`s to `*.r2.cloudflarestorage.com`, **no upload
   bytes to the api origin**, then one `POST /games/{id}/uploads/complete`. See
   `infra/README.md` for the bucket settings this depends on.
4. **GPU offload** — the worker log should say `Ball tracking ran on Modal GPU`
   and `Pose refinement returned N windows from Modal GPU`, and both `clipfarm-ball-tracking` and
   `clipfarm-pose` should show a run on the Modal dashboard. A `falling back to
   local CPU` line means the tokens or the Modal deploy are missing; no torch
   ships in this image, so that fallback finds none and quietly degrades the
   labels — this check is the one that catches it.

## Uptime and snapshots

**Uptime** (CF-693): `.github/workflows/uptime.yml` probes `https://clipfarm.ca/`
and `https://api.clipfarm.ca/health` every five minutes from GitHub. A failure
opens one GitHub issue labelled `outage`, which emails the repo's watchers; the
first passing check closes it. Run it by hand from the Actions tab
("Uptime" → "Run workflow"). GitHub pauses the schedule after 60 days without a
commit; re-enable it from the same page.

**Snapshots** (CF-693): Lightsail takes a snapshot of `clipfarm-prod-1` every day
at 08:00 UTC and keeps the last seven (Lightsail console → the instance →
Snapshots). A snapshot holds the whole disk, including `.env.docker`, Redis and
Caddy's certificates. To restore, create a new instance from a snapshot (same
bundle or larger), move the static IP `clipfarm-prod-ip` to it, and re-apply the
firewall: rules belong to the instance, not the snapshot, so the new one starts
with Lightsail's defaults (22 open to everyone, no 443). Set 80, 443 and 22 from
your IP as described at the top of this file. Then check `$C ps` (see "Operating
it") — the containers start on boot. DNS does not change because the IP does
not.

## Hostnames and HTTPS

Caddy (`deploy/Caddyfile`) serves `WEB_HOST` and `API_HOST` from `.env.docker`
and gets and renews their certificates itself. Production is `clipfarm.ca` /
`api.clipfarm.ca`, with DNS A records pointing at the static IP. Staging used
`<ip-with-dashes>.sslip.io` names, which need no DNS records at all.

**Only the apex is a configured origin** — in `CORS_ORIGINS`, in Supabase's
Site URL, and in the R2 CORS policy. Caddy redirects `www` to it (see the
Caddyfile), so `www` never becomes an origin any of them has to know about;
serving it for real would mean adding it to all three.

## One-time setup outside the box

None of this lives on the instance, so none of it is redone when the box is
rebuilt — but each step has to have been done for the site to work.

### Supabase tier (CF-18)

The free tier auto-pauses after ~7 days idle, which takes the whole app down.
**CF-18 (#78)** mitigates this on the free tier with a scheduled keepalive
query, so Pro is not strictly required just to avoid the pause. Pro (~$25/mo)
is still recommended before real users for reasons the keepalive doesn't cover
— **automated daily backups** (the free tier has none — the biggest gap for
real user data), higher connection limits, and more compute headroom.

**Supabase pooler + asyncpg:** the transaction-mode pooler doesn't support
prepared statements. If you hit `prepared statement already exists`, use the
session-mode pooler port (5432), which is also what the worker's lock needs.

### R2 CORS for the web origin

Uploads go browser → R2 directly (CF-163), so an origin the bucket does not
allow fails at preflight however the services are configured.

```bash
npx wrangler@4 r2 bucket cors list clipfarm
```

`https://clipfarm.ca` is applied. Serving the site from any other host — a
staging sslip.io name, say — means adding it: edit `origins` in
`infra/r2-cors.json` and re-apply.

```bash
npx wrangler@4 r2 bucket cors set clipfarm --file infra/r2-cors.json
```

Edit the file rather than issuing a second command: `cors set` replaces the
policy instead of merging, so a second invocation drops what the first one
set. See `infra/README.md`.

### Supabase auth URLs and the confirmation email

- Supabase → Authentication → **URL Configuration**: set Site URL to the web
  domain and add `https://<web-domain>/auth/callback` to **Redirect URLs**.
  Google sign-in lands there; a link back to any other path is rejected by
  Supabase and the user gets "requested path is invalid".
- Supabase → Authentication → **Email Templates** → *Confirm signup*: replace the
  default `{{ .ConfirmationURL }}` link with

  ```html
  <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup">Confirm your email</a>
  ```

  **This is required, not optional.** The default template sends a PKCE link that
  only works in the browser that started signup — sign up on a laptop, tap the
  link on a phone, and it fails with `bad_code_verifier`. `/auth/confirm` verifies
  the token server-side, so any browser works. Until the template is changed the
  route is never reached and nothing improves (CF-16).

  The link is built from **Site URL**, so it must point at the web domain — a
  preview or staging deploy on another host needs its own Supabase project.

  Keep `type=signup` exactly as written. `/auth/confirm` only accepts the types
  it has a destination for and rejects the rest, so Supabase's generic
  `type=email` example bounces to the login page instead of confirming. Wiring
  another template (password reset, email change) means adding its type to the
  route *and* deciding where that link should land — reset in particular must
  not drop the user on `/games` still needing a new password.

### Custom SMTP for auth emails (CF-17)

> ⚠️ **Unlike the other steps in this file, this one has not been executed
> against the live project.** It is written from provider and Supabase docs, not
> from a run. Treat the field values as *expected* and verify each against what
> the dashboard actually shows — Supabase in particular moves auth settings
> between pages between releases, so a nav path that doesn't match is far more
> likely to be this doc being stale than you being in the wrong project. Correct
> this section as you go and drop this banner once it has been walked once.

**Supabase's built-in sender is not a production mailer.** It is rate-limited to
a couple of messages per hour per project (Supabase has lowered this number
before — read the current value off Authentication → Rate Limits rather than
trusting this line), it sends from a shared Supabase domain nobody can
authenticate as us, and it is documented as being for development only.

Two distinct failure modes follow, and they are worth keeping apart because only
one of them is silent:

- **Over the per-hour cap** the signup call itself fails —
  `over_email_send_rate_limit`, HTTP 429. `web/src/app/signup/page.tsx` renders
  `error.message` in the red alert box, so the user is told and the cause is
  named. Loud, and already surfaced.
- **Under the cap but the send fails afterwards** (bad credentials, unverified
  sender, provider outage) Supabase accepts the signup and the delivery fails
  behind it. Nothing propagates back: the user sits on "Check your inbox"
  forever. **This is the case custom SMTP and the verification below exist for.**

Do this **after** the auth URLs above — the sending domain and the Site URL
both depend on the real domain existing.

**Provider: Resend.** 3k emails/month free, SMTP endpoint, per-message logs.
Nothing below is Resend-specific except the hostname and the username: any
provider that exposes SMTP works the same way, and swapping means changing the
five fields in the Supabase form.

Substeps are lettered so that a reference to one can't be mistaken for a
reference to a numbered **step** of this file.

- **(a) Resend → Domains → Add Domain.** Use a *subdomain*, e.g.
  `mail.clipfarm.ca`, not the apex. Auth mail then can't damage the apex
  domain's reputation, and it keeps any future marketing sender independent.

- **(b) Add the DNS records it shows** in Cloudflare, on the subdomain — DKIM and
  SPF as `TXT`, the return-path `MX`, and for some DKIM configurations a
  `CNAME`. **Any `CNAME` must be set to "DNS only"** (grey cloud); proxying it
  breaks verification. `MX` and `TXT` records have no proxy toggle at all, so
  don't go hunting for one there. Verification usually lands in minutes.

- **(c) Add a DMARC record for the sending subdomain:**
  `_dmarc.mail.clipfarm.ca  TXT  "v=DMARC1; p=none; rua=mailto:<a real mailbox>"`.

  Publish it on the **subdomain**, not just the apex. DMARC falls back to the
  organizational domain when a subdomain has no record of its own, so an apex
  policy with no `sp=` governs auth mail too — and tightening the apex later for
  a marketing sender would silently tighten confirmation mail with it, which is
  exactly the isolation substep (a) was chosen to buy. (Publishing `sp=none` on
  the apex instead works, but the subdomain record is harder to undo by
  accident.)

  `rua=` is a **placeholder — put an address that actually receives mail there.**
  Reports sent to a non-existent mailbox are dropped, and then the "tighten once
  the reports are clean" condition below can never be evaluated. Start at
  `p=none` and only move to `quarantine` on clean reports; going straight to a
  strict policy is a good way to have your own confirmation mail rejected.

- **(d) Resend → API Keys → Create**, permission **Sending access**. Copy it
  once; it isn't shown again.

- **(e) Supabase → Authentication → Emails → SMTP Settings → Enable Custom SMTP**
  (older dashboards file this under Project Settings → Auth):

  | Field | Value |
  |---|---|
  | Host | `smtp.resend.com` |
  | Port | Start with `465` (implicit TLS); if the connection fails, switch to `587` (STARTTLS). Resend supports both, and which one a given Supabase project prefers hasn't been confirmed against the live dashboard. `25` is blocked everywhere and will just time out. |
  | Username | `resend` — literally that string, not an email address |
  | Password | the API key from substep (d) |
  | Sender email | `noreply@mail.clipfarm.ca` — must be on the **verified** domain, or every send is rejected |
  | Sender name | `ClipFarm` |

- **(f) Supabase → Authentication → Rate Limits → "Emails sent per hour".** Custom
  SMTP does not raise this by itself — the ceiling stays where it was until you
  raise it. Set it to something that covers a launch-day burst (e.g. 100/hr) and
  keep it *below* the provider's own limit. That way the ceiling you hit first is
  Supabase's, which fails loudly as `over_email_send_rate_limit` on the signup
  call, rather than the provider's, which fails after Supabase has already told
  the user to check their inbox.

**Verify:** sign up with a real address on the live domain and confirm three
things — the mail arrives, **Resend → Logs** shows the send (this is where a
rejected sender or bad key surfaces; Supabase's own UI won't tell you), and it
lands in the inbox rather than spam. Gmail and Outlook are the two worth checking;
they weigh SPF/DKIM alignment differently.

**Notes:**
- **No repo or box secret is involved.** The API key lives only in Supabase's
  dashboard, which is what CF-90 wants — don't mirror it into `.env.docker`.
- **Rotating the key is a two-step:** create the new key in Resend, paste it into
  Supabase, *then* revoke the old one. Revoking first silently breaks signup.
- **Nothing detects a later silent failure — accepted for now, with one cheap
  mitigation.** The verification above is one-time. A botched rotation, an
  exhausted free tier, or a lapsed domain verification stops delivery while
  `/healthz` stays green and Sentry sees nothing: the failure is inside Supabase's
  mailer, not in any code this repo runs, so the first signal is a user complaint.
  Blind operation is tolerable at current volume, but **turn on Resend's bounce
  and delivery-failure notifications** while you're in the dashboard — it costs a
  checkbox and converts the silent case into an email. Real alerting belongs with
  CF-89 (#107).
- **Only *Confirm signup* is wired today.** That is the one template the step
  above rewrote and the only type `/auth/confirm` accepts, so it is the only auth mail
  that goes out — there is no password-reset flow in the app yet. Any template
  enabled later needs the same `token_hash` rewrite and its type added to the
  route, per the note above.
- **Deliverability degrades if this domain is only used for auth mail in
  bursts.** A domain that sends nothing for weeks and then 200 messages in an hour
  looks like a compromised sender. Not worth engineering around now, but it is the
  likely explanation if mail suddenly starts landing in spam after a quiet period.

## Security (CF-90)

- No production secret lives in a file in this repo — they are in the box's
  `~/clipfarm/shared/.env.docker` (chmod 600) and in the providers' own
  dashboards.
- **Rotate any credential that has ever been shared in plaintext** (chat,
  tickets, screenshots) — notably the Modal tokens and the Supabase DB
  password. Set the fresh value in the box's `.env.docker` and redeploy.
