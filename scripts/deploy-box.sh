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

# Fails here, by name, on any `:?` variable missing from .env.docker, before a
# single image is built.
"${C[@]}" config --quiet

"${C[@]}" build api worker web

"${C[@]}" up -d --wait redis
"${C[@]}" run --rm --no-deps api /app/scripts/predeploy-migrate.sh

"${C[@]}" up -d --remove-orphans caddy web api worker redis
"${C[@]}" ps --format 'table {{.Service}}\t{{.Status}}'
