#!/bin/sh
# A MIA app: install or update in one command (kit v0.5.2, docker-deploy skill; DEPLOY.md, "For the operator"). Run it
# from the folder unpacked from the package the app's owner sends. It builds the image, replaces the running
# container and keeps the data (a named volume); the version that ran before stays, for a rollback.
#   ./deploy.sh              install, or update to this folder's version
#   ./deploy.sh --rollback   go back to the version that ran before
# Optional settings, as environment variables:
#   DEPLOY_ENV_FILE  the env file with the secrets and PUBLIC_URL (default: ~/<app>.env)
#   DEPLOY_PUBLISH   docker's -p (default 3000:3000; 127.0.0.1:3000:3000 on the computer that signs in itself)
set -eu
cd "$(dirname "$0")"

# --- The app's values: set them once, in the app's copy of this file
APP=mia-app                      # the container's and the image's name, and the app's name in messages
VOLUME="$APP-data"               # the data folder's named volume: it survives updates
ENV_FILE="${DEPLOY_ENV_FILE:-$HOME/$APP.env}"
PUBLISH="${DEPLOY_PUBLISH:-3000:3000}"
# Optional (F-153): the database server's name, when only a VPN's or the intranet's DNS knows it, and its address.
# The container maps the name when this host cannot resolve it. Leave both empty for none.
DB_HOST=""
DB_IP=""
# ---

IMAGE="$APP"
VERSION="$(cat VERSION 2>/dev/null || echo unversioned)"
HOST_PORT="$(echo "$PUBLISH" | awk -F: '{print $(NF-1)}')"

say() { printf '%s\n' "$*"; }
fail() { printf 'deploy: %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || fail "docker is not installed, or not on PATH."
docker info >/dev/null 2>&1 || fail "docker is not running, or this user may not use it."
[ -f "$ENV_FILE" ] || fail "no env file at $ENV_FILE: put there the file you were sent, or set DEPLOY_ENV_FILE."
grep -q '^ANTHROPIC_API_KEY=.' "$ENV_FILE" || say "Note: no ANTHROPIC_API_KEY in $ENV_FILE, so MIA Assistant will be off."
grep -q '^DATABASE_URL=.' "$ENV_FILE" || say "Note: no DATABASE_URL in $ENV_FILE, so saving to the database will be off."
grep -q '^PUBLIC_URL=https://' "$ENV_FILE" || say "Note: no PUBLIC_URL in $ENV_FILE, so the login works on http://127.0.0.1:$HOST_PORT only."

# getent is missing on macOS, so there the name is always mapped: Docker's virtual machine does not use the Mac's VPN DNS
ADD_HOST=""
if [ -n "$DB_HOST" ] && [ -n "$DB_IP" ] && ! getent hosts "$DB_HOST" >/dev/null 2>&1; then ADD_HOST="--add-host $DB_HOST:$DB_IP"; fi

start() {
  # shellcheck disable=SC2086 # ADD_HOST is empty or two words on purpose
  docker run -d --name "$APP" --restart unless-stopped $ADD_HOST -p "$PUBLISH" --env-file "$ENV_FILE" -v "$VOLUME:/data" "$1" >/dev/null
}

# Healthy within about 90 s, or the reason it is not
healthy() {
  i=0
  while [ "$i" -lt 45 ]; do
    state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$APP" 2>/dev/null || echo gone)"
    case "$state" in
      "running healthy") return 0 ;;
      *unhealthy*|restarting*|exited*|dead*|gone) return 1 ;;
    esac
    sleep 2
    i=$((i + 1))
  done
  return 1
}

if [ "${1:-}" = "--rollback" ]; then
  docker image inspect "$IMAGE:previous" >/dev/null 2>&1 || fail "there is no previous version to go back to."
  docker rm -f "$APP" >/dev/null 2>&1 || true
  start "$IMAGE:previous"
  if healthy; then say "$APP is back on the previous version: http://127.0.0.1:$HOST_PORT"; exit 0; fi
  docker logs --tail 20 "$APP" 2>&1
  fail "the previous version did not start; the lines above are its log."
fi

say "Building $APP $VERSION (a few minutes the first time)..."
# Every build carries the label mia.app=<app>, so the prune below keeps to this app's own images (F-155)
if ! docker build --label "mia.app=$APP" -t "$IMAGE:$VERSION" -t "$IMAGE:latest" . >build.log 2>&1; then
  tail -n 30 build.log >&2
  fail "the build failed; build.log in this folder has the whole output. The running version was not touched."
fi

had_previous=no
if docker container inspect "$APP" >/dev/null 2>&1; then
  docker tag "$(docker container inspect -f '{{.Image}}' "$APP")" "$IMAGE:previous"
  docker rm -f "$APP" >/dev/null
  had_previous=yes
fi

if start "$IMAGE:$VERSION" 2>start.log && healthy; then
  # Older versions' tags go; latest, previous and this one stay
  for tag in $(docker image ls "$IMAGE" --format '{{.Tag}}'); do
    case "$tag" in latest|previous|"$VERSION") ;; *) docker image rm "$IMAGE:$tag" >/dev/null 2>&1 || true ;; esac
  done
  # and the untagged images they leave (about 1 GB each): this app's only, by its label, never another app's or another
  # team's on a shared host (F-155), and never one a container uses
  docker image prune -f --filter "label=mia.app=$APP" >/dev/null 2>&1 || true
  say "$APP $VERSION is up: http://127.0.0.1:$HOST_PORT (docker logs $APP shows its log)."
  exit 0
fi

# The new version did not start: why, then the version that ran before, started again by itself (F-156), so a failed
# update never leaves the app down while the old one could run
if docker container inspect "$APP" >/dev/null 2>&1; then docker logs --tail 20 "$APP" 2>&1; fi
cat start.log >&2
docker rm -f "$APP" >/dev/null 2>&1 || true
if [ "$had_previous" = yes ]; then
  if start "$IMAGE:previous" 2>>start.log && healthy; then
    fail "$APP $VERSION did not start (the lines above say why). The version that ran before is running again: http://127.0.0.1:$HOST_PORT"
  fi
  docker rm -f "$APP" >/dev/null 2>&1 || true
  cat start.log >&2
  fail "$APP $VERSION did not start, and neither did the version before: $APP is down. The lines above say why (a port already taken on this host is the usual cause)."
fi
fail "$APP $VERSION did not start; the lines above say why."
