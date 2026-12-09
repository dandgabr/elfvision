#!/usr/bin/env bash
# Build against the installed Plasma SDK and deploy the widget for this user.
set -euo pipefail

base=$(cd -- "$(dirname -- "$0")" && pwd)
mode=${1:-}
case "$mode" in
    --help|-h) echo 'Usage: ./install.sh [--check | --uninstall]'; exit 0 ;;
    ''|--check|--uninstall) ;;
    *) echo 'Usage: ./install.sh [--check | --uninstall]' >&2; exit 2 ;;
esac
(( $# <= 1 )) || exit 2
(( EUID != 0 )) || { echo 'Run this installer as your desktop user.' >&2; exit 1; }
command -v python3 >/dev/null || { echo 'Python 3 is required.' >&2; exit 1; }
if [[ "$mode" == --uninstall ]]; then
    owned_unit=$(python3 -I "$base/deploy-kde-install.py" owned-unit)
    if [[ -n "$owned_unit" ]] && command -v systemctl >/dev/null &&
        [[ $(systemctl --user show -p FragmentPath --value elfvision.service 2>/dev/null) == "$owned_unit" ]]; then
        systemctl --user stop elfvision.service
    fi
    python3 -I "$base/deploy-kde-install.py" uninstall
    if command -v systemctl >/dev/null; then
        systemctl --user daemon-reload 2>/dev/null || true
    fi
    echo 'Removed the Plasma widget. Account settings and vault entries were kept. Log out and back in to unload the widget.'
    exit 0
fi

desktop=${XDG_CURRENT_DESKTOP:-}
case ":${desktop^^}:" in
    *:KDE:*|*:PLASMA:*) ;;
    *) echo 'Log in to KDE Plasma to use this installer.' >&2; exit 1 ;;
esac
missing=0
for program in plasmashell cmake gjs msgfmt glib-compile-schemas; do
    if ! command -v "$program" >/dev/null; then
        printf 'Missing required tool: %s\n' "$program" >&2
        missing=1
    fi
done
(( !missing )) || exit 1
test -x /usr/bin/flock || { echo 'The runtime requires /usr/bin/flock from util-linux.' >&2; exit 1; }
version=$(plasmashell --version)
if [[ ! "$version" =~ ^plasmashell\ 6\.([0-9]+)(\.|[[:space:]]|$) || ${BASH_REMATCH[1]} -lt 4 ]]; then
    echo 'This widget requires KDE Plasma 6.4 or later in the Plasma 6 series.' >&2
    exit 1
fi
gjs -c "imports.gi.versions.Soup = '3.0'; void imports.gi.GLibUnix; void imports.gi.GioUnix; void imports.gi.Soup; void imports.gi.Secret;" ||
    { echo 'Install the GObject-introspection typelibs for GLib, Gio, Soup 3 and Secret.' >&2; exit 1; }
test -f "$base/source/desktop/kde/CMakeLists.txt" || { echo 'The Plasma sources are missing from this bundle.' >&2; exit 1; }

scratch=$(mktemp -d)
trap 'python3 -I -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$scratch"' EXIT
prefix="$HOME/.local/share/elfvision/plasma/current"
if [[ "$prefix" != /* || "$prefix" == *:* || "$prefix" == *$'\n'* ]]; then
    echo 'The home directory needs an absolute path without colons or line breaks.' >&2
    exit 1
fi
if ! cmake -S "$base/source/desktop/kde" -B "$scratch/build" -DBUILD_TESTING=OFF \
        -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$prefix" \
        -DKDE_INSTALL_USE_QT_SYS_PATHS=OFF -DKDE_INSTALL_QTPLUGINDIR=qt-plugins \
        -DKDE_INSTALL_LIBEXECDIR=libexec -DKDE_INSTALL_DATAROOTDIR=share; then
    echo 'Plasma widget configuration failed. Check your compiler and the Qt 6, KDE Frameworks, Plasma and Extra CMake Modules development files.' >&2
    exit 1
fi
if [[ "$mode" == --check ]]; then
    echo 'Plasma widget build requirements met.'
    exit 0
fi
cmake --build "$scratch/build" --parallel "${CMAKE_BUILD_PARALLEL_LEVEL:-2}"
DESTDIR="$scratch/staged" cmake --install "$scratch/build"
python3 -I "$base/deploy-kde-install.py" install "$scratch/staged$prefix"
if command -v systemctl >/dev/null; then
    systemctl --user daemon-reload 2>/dev/null || true
fi
echo 'Elfvision is installed. Log out and back in, then open Add Widgets and add Elfvision to your panel.'
