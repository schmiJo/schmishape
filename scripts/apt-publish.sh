#!/bin/bash
# Puts what apt-repo.sh made online: the packages first, and the lists that name them only once every package is there whole.
# Usage: apt-publish.sh <folder of apt-repo.sh> <GitHub repository> [release]
set -euo pipefail
from=$1 repo=$2 release=${3:-stable}
there() { gh release view "$release" -R "$repo" --json assets -q '.assets[]|"\(.name) \(.state) \(.digest)"' | grep -qxF "$1 uploaded sha256:$(sha256sum "$2" | cut -d' ' -f1)"; }
put() { # <file> <name>
  local as; as=$(mktemp -d); cp "$1" "$as/$2"
  for _ in 1 2 3 4; do
    if there "$2" "$1"; then rm -rf "$as"; echo "$2 is there"; return; fi
    gh release upload "$release" -R "$repo" --clobber "$as/$2" || true
  done
  there "$2" "$1" || { rm -rf "$as"; echo "$2 didn't arrive, so nothing after it was changed" >&2; exit 1; }
  rm -rf "$as"
}
for f in "$from"/*.deb; do put "$f" "$(basename "$f")"; done
for f in Packages Packages.gz Release Release.gpg InRelease schmishape.gpg; do put "$from/$f" "$f"; done
# The page's download link, always the newest.
put "$(ls "$from"/schmishape_*.deb)" schmishape.deb
