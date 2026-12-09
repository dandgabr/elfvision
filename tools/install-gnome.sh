#!/usr/bin/env bash
# Install the native GNOME Shell extension for the current user.
set -euo pipefail

uuid=gnome-ai-quota@dandgabr.github.io
bundle=$(cd -- "$(dirname -- "$0")" && pwd)/elfvision-gnome.shell-extension.zip
mode=${1:-}
case "$mode" in
    --help|-h) echo 'Usage: ./install.sh [--check | --uninstall]'; exit 0 ;;
    ''|--check|--uninstall) ;;
    *) echo 'Usage: ./install.sh [--check | --uninstall]' >&2; exit 2 ;;
esac
(( $# <= 1 )) || exit 2
(( EUID != 0 )) || { echo 'Run this installer as your desktop user.' >&2; exit 1; }
command -v gnome-extensions >/dev/null ||
    { echo 'Missing the gnome-extensions utility from GNOME Shell.' >&2; exit 1; }
if [[ "$mode" == --uninstall ]]; then
    gnome-extensions uninstall "$uuid"
    if command -v systemctl >/dev/null &&
        [[ $(systemctl --user show -p Transient --value elfvision.service 2>/dev/null) == yes ]] &&
        [[ $(systemctl --user show -p Description --value elfvision.service 2>/dev/null) == 'Elfvision GNOME session monitor' ]]; then
        systemctl --user stop elfvision.service
    fi
    echo 'Removed the GNOME extension. Account settings and vault entries were kept.'
    exit 0
fi

desktop=${XDG_CURRENT_DESKTOP:-}
case ":${desktop^^}:" in
    *:GNOME:*|*:GNOME-CLASSIC:*) ;;
    *) echo 'Log in to GNOME Shell to use this installer.' >&2; exit 1 ;;
esac
command -v gnome-shell >/dev/null ||
    { echo 'Missing the gnome-shell executable.' >&2; exit 1; }
version=$(gnome-shell --version)
if [[ ! "$version" =~ ^GNOME\ Shell\ (50|51)(\.|[[:space:]]|$) ]]; then
    echo 'This extension requires GNOME Shell 50 or 51.' >&2
    exit 1
fi
test -x /usr/bin/flock || { echo 'The runtime requires /usr/bin/flock from util-linux.' >&2; exit 1; }
command -v gjs >/dev/null &&
    gjs -c "imports.gi.versions.Soup = '3.0'; imports.gi.versions.Gtk = '4.0'; imports.gi.versions.Adw = '1'; void imports.gi.GLibUnix; void imports.gi.GioUnix; void imports.gi.Soup; void imports.gi.Secret; void imports.gi.Gtk; void imports.gi.Adw;" ||
    { echo 'Install GJS and the GObject-introspection typelibs for GLib, Gio, Soup 3, Secret, GTK 4 and Adwaita 1.' >&2; exit 1; }
test -f "$bundle" || { echo 'The GNOME extension ZIP is missing from this bundle.' >&2; exit 1; }
if [[ "$mode" == --check ]]; then
    echo 'GNOME Shell installation requirements met.'
    exit 0
fi

gnome-extensions install --force "$bundle"
if gnome-extensions enable "$uuid" 2>/dev/null; then
    echo 'Elfvision is installed and enabled. After an upgrade, log out and back in to reload its code.'
else
    echo 'Elfvision is installed. Log out and back in, then enable Elfvision in the Extensions app.'
    printf 'You can also use: gnome-extensions enable %s\n' "$uuid"
fi
