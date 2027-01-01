#!/bin/sh
# Puts a built schmishape (its dist folder) into app/, and tells the page what its kernel is called.
# Usage: ./update-app.sh ../schmishape/dist
set -e
cd "$(dirname "$0")"
[ -f "$1/index.html" ] || { echo "Usage: $0 <schmishape's dist folder>"; exit 1; }
if [ "$(realpath "$1")" != "$(realpath app)" ]; then rm -rf app; cp -r "$1" app; fi
echo "window.ENGINE = '$(ls app/assets/engine-*.wasm)';" > assets/engine.js
cat assets/engine.js
