#!/usr/bin/env bash
# Copy Clipix to a remote machine and install it there.
#
#   scripts/deploy.sh elabins@10.185.35.38
#
# Uses ssh, so set up a key (ssh-copy-id) or expect a password prompt per call.
set -euo pipefail

HOST="${1:?usage: deploy.sh user@host}"
UUID="clipix@elabins.com"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REMOTE_DIR="~/.local/share/gnome-shell/extensions/$UUID"

cd "$ROOT"
# COPYFILE_DISABLE and the ._* exclude keep macOS from shipping AppleDouble
# sidecars, which land in schemas/ and make glib-compile-schemas fail.
COPYFILE_DISABLE=1 tar -cz \
    --exclude 'gschemas.compiled' \
    --exclude '.DS_Store' \
    --exclude '._*' \
    -f - "$UUID" | ssh "$HOST" "
    set -e
    mkdir -p ~/.local/share/gnome-shell/extensions
    rm -rf $REMOTE_DIR
    tar -xz -C ~/.local/share/gnome-shell/extensions
    glib-compile-schemas $REMOTE_DIR/schemas
    echo installed to $REMOTE_DIR
"
