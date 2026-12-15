#!/bin/sh
# Pre-deploy migration for the api: apply migrations once per deploy, before any
# new container starts. Not on every container boot — replicas would race the
# schema, and the api's own start command skips a non-local database for that
# reason (CF-189).
#
# scripts/deploy-box.sh runs this in a one-off api container after every image
# has built and before the running containers are replaced (DEPLOY_AWS.md), so a
# failed migration leaves the live site on the old code and the old schema. It
# was Render's `preDeployCommand` until CF-685 moved production to the AWS box,
# and kept its own file for the reason Render needed one (CF-170): a quoted
# `sh -lc '...'` body handed to a runner that does not tokenize it arrives as a
# single word and fails before anything runs.
#
# The `cd` is kept rather than relying on the image's final WORKDIR: alembic
# resolves alembic.ini from the working directory, and a caller that overrides
# the working directory would otherwise migrate nothing.
set -e

cd /app/api
exec alembic upgrade head
