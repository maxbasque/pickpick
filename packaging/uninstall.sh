#!/usr/bin/env bash
# Remove what install.sh added. Your databases and settings are kept.
set -euo pipefail
share="${XDG_DATA_HOME:-$HOME/.local/share}"
rm -f "$HOME/.local/bin/pickpick" "$share/applications/pickpick.desktop" \
  "$share/icons/hicolor/scalable/apps/pickpick.svg"
rm -rf "$HOME/.local/lib/pickpick"
update-desktop-database "$share/applications" >/dev/null 2>&1 || true
echo "Removed the app. Your data is still in $share/pickpick."
