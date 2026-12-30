# Production on AWS (Lightsail)

Production runs on one AWS Lightsail instance (CF-685), paid from AWS credits.
It replaced Render; `DEPLOY_RENDER.md` and `render.yaml` describe the old setup
and stay until the cutover is final.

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
~/clipfarm/shared/.env.docker     secrets and settings — the only copy; chmod 600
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
minutes to finish, then the game waits out Redis's visibility timeout (up to
two hours) before it is reprocessed (`task_acks_late`).

**`NEXT_PUBLIC_*` changes need a deploy**, not a restart — they are compiled
into the web bundle.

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
