#!/bin/sh
# Starts bridge.mjs on Node, or on the one inside the app if the computer has none.
at="$(dirname "$0")/bridge.mjs"
command -v node >/dev/null 2>&1 && exec node "$at"
for app in /opt/schmishape/schmishape /snap/schmishape/current/app/schmishape; do
  [ -x "$app" ] && ELECTRON_RUN_AS_NODE=1 exec "$app" "$at"
done
echo "schmishape isn't installed, and there's no Node to say so with. See the plugin's README." >&2
exit 1
