#!/bin/sh
# Herdr plugin pane entrypoint. Herdr spawns argv directly with the plugin root
# as cwd, so this just hands off to the real launcher.
set -eu
dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
exec "$dir/bin/herdquest" "$@"
