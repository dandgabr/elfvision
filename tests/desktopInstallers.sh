#!/usr/bin/env bash
# The installers validate the session/dependencies before changing a home directory.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
root=$PWD
scratch=$(mktemp -d)
trap 'python3 -I -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$scratch"' EXIT
export HOME="$scratch/home" XDG_CONFIG_HOME="$scratch/config" XDG_DATA_HOME="$scratch/data"
mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$scratch/bin" "$scratch/gnome" "$scratch/kde/source/desktop/kde"
export PATH="$scratch/bin:$PATH"

cp tools/install-gnome.sh "$scratch/gnome/install.sh"
cp tools/install-kde.sh "$scratch/kde/install.sh"
cp tools/deploy-kde-install.py "$scratch/kde/deploy-kde-install.py"
touch "$scratch/gnome/elfvision-gnome.shell-extension.zip" "$scratch/kde/source/desktop/kde/CMakeLists.txt"
export INSTALL_TEST_LOG="$scratch/calls"
cat >"$scratch/bin/gnome-shell" <<'SH'
#!/bin/sh
printf '%s\n' 'GNOME Shell 51.1'
SH
cat >"$scratch/bin/plasmashell" <<'SH'
#!/bin/sh
printf '%s\n' 'plasmashell 6.8.4'
SH
cat >"$scratch/bin/gjs" <<'SH'
#!/bin/sh
exit 0
SH
cat >"$scratch/bin/gnome-extensions" <<'SH'
#!/bin/sh
printf '%s\n' "$*" >>"$INSTALL_TEST_LOG"
SH
chmod +x "$scratch/bin/"*

if XDG_CURRENT_DESKTOP=KDE bash "$scratch/gnome/install.sh" >"$scratch/error" 2>&1; then
    echo 'GNOME installer accepted a Plasma session' >&2
    exit 1
fi
test ! -e "$INSTALL_TEST_LOG"
XDG_CURRENT_DESKTOP=ubuntu:GNOME bash "$scratch/gnome/install.sh" --check
test ! -e "$INSTALL_TEST_LOG"
XDG_CURRENT_DESKTOP=ubuntu:GNOME bash "$scratch/gnome/install.sh"
grep -q '^install --force ' "$INSTALL_TEST_LOG"
grep -qx 'enable gnome-ai-quota@dandgabr.github.io' "$INSTALL_TEST_LOG"
XDG_CURRENT_DESKTOP=KDE bash "$scratch/gnome/install.sh" --uninstall
grep -qx 'uninstall gnome-ai-quota@dandgabr.github.io' "$INSTALL_TEST_LOG"

if XDG_CURRENT_DESKTOP=GNOME bash "$scratch/kde/install.sh" >"$scratch/error" 2>&1; then
    echo 'Plasma installer accepted a GNOME session' >&2
    exit 1
fi
test ! -d "$XDG_DATA_HOME/elfvision"

python3 -I "$root/tests/desktopInstallers.test.py"
