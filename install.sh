#!/bin/sh
# Put `herdquest` on your PATH the way `btop` is: one symlink, no build step.
#   ./install.sh            -> ~/.local/bin/herdquest
#   PREFIX=/usr/local ./install.sh
set -eu
dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
bindir="${PREFIX:-$HOME/.local}/bin"
mkdir -p "$bindir"
ln -sf "$dir/bin/herdquest" "$bindir/herdquest"
echo "linked $bindir/herdquest -> $dir/bin/herdquest"
case ":$PATH:" in
  *":$bindir:"*) ;;
  *) echo "note: $bindir is not on your PATH — add it in ~/.zshrc" ;;
esac
"$bindir/herdquest" --version >/dev/null && echo "ok: herdquest $("$bindir/herdquest" --version)"
