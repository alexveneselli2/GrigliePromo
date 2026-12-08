#!/bin/sh
# A MIA app's container start (kit v0.5.2, docker-deploy skill; the Dockerfile's ENTRYPOINT): checks the settings and
# the data folder, gives the data folder its starting files, then runs the app. Paths are relative to the app's folder
# (WORKDIR /app), so the same script runs from a plain copy of the source.
set -eu

data="${MIA_DATA_DIR:-/data}"

if [ -z "${STRATEGY_BASE_URL:-}" ]; then
  echo "STRATEGY_BASE_URL is not set: put it in the env file, or in the Dockerfile's ENV." >&2
  exit 1
fi

if ! mkdir -p "$data" 2>/dev/null || ! touch "$data/.write-check" 2>/dev/null; then
  echo "The data folder $data is not writable by uid $(id -u). Use a named volume (-v <app>-data:/data)," >&2
  echo "or give the host folder to uid $(id -u): chown -R $(id -u):$(id -g) <host folder>." >&2
  exit 1
fi
rm -f "$data/.write-check"

# The starting files the image holds (the Dockerfile's SEED_FILES), only those the data folder does not have yet:
# an update never overwrites the app's own files.
for f in seed/*; do
  [ -f "$f" ] || continue
  name="$(basename "$f")"
  if [ ! -e "$data/$name" ]; then
    cp "$f" "$data/$name"
    echo "Data folder: $name copied from the image."
  fi
done

if [ -z "${ANTHROPIC_API_KEY:-}" ]; then
  echo "ANTHROPIC_API_KEY is not set: the app runs, MIA Assistant stays off. Pass it with --env-file." >&2
fi

exec node --import tsx src/web/main.ts
