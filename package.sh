#!/bin/sh
# A MIA app: the package the operator deploys with ./deploy.sh (kit v0.5.2, docker-deploy skill; DEPLOY.md). Run it in
# the app's repository. It holds the committed source (git archive, so never .env.local, the importer's data or var/),
# the data folder's starting files (the Dockerfile's SEED_FILES, used on the first install only) and a VERSION file.
# It refuses while tracked files have uncommitted changes, so a package is always a commit.
#   ./package.sh [folder]    writes <app>-<date>-<commit>.tar.gz there (default: the folder above this repository)
set -eu
cd "$(dirname "$0")"

# --- The app's value: set it once, in the app's copy of this file (the same name as in deploy.sh)
APP=griglie-promo
# ---

# The starting files, as the Dockerfile lists them: one list for both
SEED_FILES="$(sed -n 's/^ARG SEED_FILES="\(.*\)"$/\1/p' Dockerfile)"

git diff --quiet HEAD -- || { echo "package: commit first; tracked files have uncommitted changes." >&2; exit 1; }
version="$(date +%Y-%m-%d)-$(git rev-parse --short HEAD)"
dir="$APP-$version"
out="$(cd "${1:-..}" && pwd)/$dir.tar.gz"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

git archive --format=tar --prefix="$dir/" -o "$tmp/package.tar" HEAD
mkdir -p "$tmp/$dir/var"
echo "$version" >"$tmp/$dir/VERSION"
extra="$dir/VERSION"
for f in $SEED_FILES; do
  if [ -f "var/$f" ]; then cp "var/$f" "$tmp/$dir/var/$f"; extra="$extra $dir/var/$f"; fi
done
# COPYFILE_DISABLE: macOS's tar would add ._ files for the extended attributes
# shellcheck disable=SC2086 # extra is a list of paths without spaces
(cd "$tmp" && COPYFILE_DISABLE=1 tar -rf package.tar $extra)
gzip -c "$tmp/package.tar" >"$out"
echo "$out"
