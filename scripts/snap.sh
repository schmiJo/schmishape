#!/bin/bash
# Packs release/linux-unpacked, as electron-builder left it, for the Snap Store: snap.sh <empty folder to build in>
# It's built in Canonical's own image, so nothing has to be installed.
set -euo pipefail
cd "$(dirname "$0")/.."
at=$(realpath "$1"); mkdir -p "$at/release"
[ -z "$(ls -A "$at/release")" ] || { echo "$at isn't empty" >&2; exit 1; }
cp -r snap "$at/"; cp -r release/linux-unpacked "$at/release/"
sed -i "s/^version: .*/version: '$(node -p 'require("./package.json").version')'/" "$at/snap/snapcraft.yaml"
# The image's snapcraft looks for its extensions where they aren't.
docker run --rm -v "$at:/project" -w /project --entrypoint "" ghcr.io/canonical/snapcraft:8_core24 sh -c \
  "apt-get update -qq && cp -r /usr/lib/python3.12/site-packages/extensions/. /usr/share/snapcraft/extensions/ && snapcraft pack --destructive-mode -v; chown -R $(id -u):$(id -g) /project"
ls -la "$at"/*.snap
