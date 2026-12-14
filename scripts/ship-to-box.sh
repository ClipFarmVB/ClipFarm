#!/usr/bin/env bash
# Deploy a commit to the AWS box (CF-685). Runs on your machine, not the box.
#
#   BOX_HOST=ubuntu@<box ip> scripts/ship-to-box.sh [git-ref]     # default origin/main
#
# It refuses while the worker has a game in flight (CF-692, deploy-box.sh).
# DEPLOY_WAIT=1 waits for the game to finish; DEPLOY_FORCE=1 deploys over it.
#
# The box holds no GitHub credentials. The commit travels as a `git archive`
# over SSH into ~/clipfarm/releases/<sha>, is built and started there by
# scripts/deploy-box.sh, and only then does ~/clipfarm/current move to it. A
# release that fails to build or migrate leaves `current` and the running site
# where they were. The five newest releases are kept, so going back is
# re-running this with an older ref.
#
# Ships committed code only: uncommitted changes in your tree are not included,
# which is the point.
set -euo pipefail

REF="${1:-origin/main}"
HOST="${BOX_HOST:?set BOX_HOST, e.g. ubuntu@<box ip> (DEPLOY_AWS.md)}"
KEY="${BOX_KEY:-$HOME/.ssh/clipfarm-prod.pem}"

git fetch -q origin
SHA="$(git rev-parse --short=12 "${REF}^{commit}")"
SSH=(ssh -i "$KEY" -o ConnectTimeout=20 "$HOST")
echo "shipping $SHA ($REF) to $HOST"

git archive --format=tar "$SHA" | "${SSH[@]}" "set -e
  R=~/clipfarm/releases/$SHA
  mkdir -p ~/clipfarm/shared \"\$R\"
  tar -x -C \"\$R\"
  ln -sfn ~/clipfarm/shared/.env.docker \"\$R/.env.docker\"
  chmod +x \"\$R\"/scripts/*.sh"

# Only ever "1" or empty, so nothing from the local environment lands in the
# remote command line as anything but a flag.
WAIT=""; [ "${DEPLOY_WAIT:-}" = 1 ] && WAIT=1
FORCE=""; [ "${DEPLOY_FORCE:-}" = 1 ] && FORCE=1

"${SSH[@]}" "set -e
  DEPLOY_WAIT=$WAIT DEPLOY_FORCE=$FORCE ~/clipfarm/releases/$SHA/scripts/deploy-box.sh $SHA
  ln -sfn ~/clipfarm/releases/$SHA ~/clipfarm/current
  cd ~/clipfarm/releases && ls -1t | tail -n +6 | xargs -r rm -rf
  echo \"current -> $SHA\""
