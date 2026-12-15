#!/usr/bin/env bash
# Build, migrate and start one release on the AWS box (CF-685).
#
# Runs ON the box, from a release directory that scripts/ship-to-box.sh unpacked:
#   ~/clipfarm/releases/<sha>/scripts/deploy-box.sh <sha>
#
# Order matters: build every image first, so a broken build leaves the running
# site alone; then migrate (scripts/predeploy-migrate.sh); then swap the
# containers. Migrating before the new code starts is the guarantee Render's
# preDeployCommand gave while production ran there, until CF-685.
set -euo pipefail

SHA="${1:?usage: deploy-box.sh <git-sha>}"
cd "$(dirname "$0")/.."

[ -f .env.docker ] || { echo "no .env.docker here - ship-to-box.sh links it from ~/clipfarm/shared"; exit 1; }

export GIT_SHA="$SHA"
C=(docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.prod.yml)

# CF-692: never swap the worker out from under a game. A killed task is not
# lost (task_acks_late), but it only comes back once Redis's visibility timeout
# runs out, so the user's game sits in "processing" for up to two hours. That
# happened on 2026-12-13.
#
# What counts is Redis's `unacked` hash: tasks the worker has taken and not yet
# finished — the one it is running and, with worker_prefetch_multiplier=1, at
# most one reserved behind it. Both are stranded by a restart. Tasks still on
# the queue are not: they wait there for the new worker.
#
# Refuses by default. DEPLOY_WAIT=1 polls until the worker is idle instead;
# DEPLOY_FORCE=1 deploys anyway. Checked twice: up front, so a busy box fails
# before a five-minute build, and again just before the swap, since a game can
# start during the build. The seconds between that check and `up` are still a
# window; this narrows the hazard, it does not lock it out.
in_flight() {
  # No redis yet (a first deploy) reads as nothing in flight.
  local n
  n="$("${C[@]}" exec -T redis redis-cli hlen unacked 2>/dev/null | tr -dc 0-9 || true)"
  echo "${n:-0}"
}
guard_worker() {
  local n
  n="$(in_flight)"
  [ "$n" -eq 0 ] && return 0
  if [ "${DEPLOY_FORCE:-}" = 1 ]; then
    echo "DEPLOY_FORCE=1: deploying over $n in-flight task(s); they rerun after Redis's visibility timeout (up to 2h)"
    return 0
  fi
  if [ "${DEPLOY_WAIT:-}" = 1 ]; then
    while [ "$n" -gt 0 ]; do
      echo "waiting for the worker: $n task(s) in flight ($(date -u +%H:%M:%S) UTC)"
      sleep 30
      n="$(in_flight)"
    done
    return 0
  fi
  echo "refusing to deploy: the worker has $n task(s) in flight, and restarting it would park them for up to 2h."
  echo "Rerun with DEPLOY_WAIT=1 to wait for it, or DEPLOY_FORCE=1 to deploy anyway (DEPLOY_AWS.md)."
  exit 3
}

# Fails here, by name, on any `:?` variable missing from .env.docker, before a
# single image is built.
"${C[@]}" config --quiet
guard_worker

"${C[@]}" build api worker web

"${C[@]}" up -d --wait redis
"${C[@]}" run --rm --no-deps api /app/scripts/predeploy-migrate.sh

guard_worker
"${C[@]}" up -d --remove-orphans caddy web api worker redis
"${C[@]}" ps --format 'table {{.Service}}\t{{.Status}}'
