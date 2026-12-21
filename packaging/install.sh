#!/usr/bin/env bash
# Install PickPick for the current Linux user; nothing needs root.
# Re-run to update. Undo with uninstall.sh.
set -euo pipefail
[ "$(uname)" = Linux ] || { echo "install: on macOS, run packaging/macos/build-app.sh <version>" >&2; exit 1; }

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bin="$HOME/.local/bin/pickpick"
share="${XDG_DATA_HOME:-$HOME/.local/share}"
icon="$share/icons/hicolor/scalable/apps/pickpick.svg"

# deno's own installer puts it outside a non-login PATH
PATH="$PATH:$HOME/.deno/bin:/home/linuxbrew/.linuxbrew/bin"
command -v deno >/dev/null || { echo "install: needs deno (https://deno.com)" >&2; exit 1; }

mkdir -p "$(dirname "$bin")"
make -C "$repo" --no-print-directory build OUT="$bin"
"$repo/packaging/fetch-libwebview.sh" "$HOME/.local/lib/pickpick" "libwebview.$(uname -m).so"
install -Dm 644 "$repo/src/web/static/icon.svg" "$icon"
mkdir -p "$share/applications"
sed -e "s|__BIN__|$bin|" -e "s|__ICON__|$icon|" "$repo/packaging/pickpick.desktop" > "$share/applications/pickpick.desktop"
update-desktop-database "$share/applications" >/dev/null 2>&1 || true
# KDE keeps rendered icons in a cache keyed by path, so a new icon at the same
# path doesn't show until that cache is dropped.
rm -f "${XDG_CACHE_HOME:-$HOME/.cache}/icon-cache.kcache"
touch "$share/icons/hicolor"
gtk-update-icon-cache -q -t "$share/icons/hicolor" >/dev/null 2>&1 || true
kbuildsycoca6 --noincremental >/dev/null 2>&1 || true
echo "Installed. Open PickPick from your app menu, or run: pickpick"
