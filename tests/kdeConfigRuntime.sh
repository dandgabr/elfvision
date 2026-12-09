#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
client=$(realpath "$1")
plugindir=$(realpath "$2")
launcher=$(realpath "${ELFVISION_KDE_CONFIG_LAUNCHER:-./elfvision}")
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export HOME="$scratch/home" XDG_RUNTIME_DIR="$scratch/runtime" XDG_CONFIG_HOME="$scratch/config"
export XDG_CACHE_HOME="$scratch/cache" XDG_DATA_HOME="$scratch/data" XDG_STATE_HOME="$scratch/state"
export XDG_CONFIG_DIRS=/etc/xdg
export LANG="${ELFVISION_KDE_TEST_LOCALE:-C.UTF-8}"
export LC_ALL="$LANG" QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software QT_PLUGIN_PATH="$plugindir"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS LANGUAGE
if [[ -n ${ELFVISION_KDE_TEST_LANGUAGE:-} ]]; then
    export LANGUAGE="$ELFVISION_KDE_TEST_LANGUAGE"
fi
mkdir -m 700 "$HOME" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME"
mkdir -m 700 "$scratch/bin"
cat >"$scratch/bin/codex" <<'EOF'
#!/bin/sh
# Synthetic OAuth application identifier for the local import test.
# app_Aa1Bb2Cc3Dd4Ee5Ff6Gg7Hh8
exit 1
EOF
chmod 700 "$scratch/bin/codex"
export PATH="$scratch/bin:$PATH"
if [[ -n ${ELFVISION_KDE_LOCALE_CATALOG:-} ]]; then
    install -D -m 644 "$ELFVISION_KDE_LOCALE_CATALOG" \
        "$XDG_DATA_HOME/locale/pt_BR/LC_MESSAGES/plasma_applet_io.github.dandgabr.elfvision.mo"
fi
# shellcheck disable=SC2016
dbus-run-session --config-file="$PWD/tools/no-secrets-session.conf" -- bash -euc '
    "$2" configure-service &
    service=$!
    trap '\''kill -TERM "$service" 2>/dev/null || true; wait "$service" || true'\'' EXIT
    "$1"
' _ "$client" "$launcher"
