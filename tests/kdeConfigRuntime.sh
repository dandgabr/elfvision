#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
client=$(realpath "$1")
plugindir=$(realpath "$2")
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export HOME="$scratch/home" XDG_RUNTIME_DIR="$scratch/runtime" XDG_CONFIG_HOME="$scratch/config"
export XDG_CACHE_HOME="$scratch/cache" XDG_DATA_HOME="$scratch/data" XDG_STATE_HOME="$scratch/state"
export LC_ALL=C.UTF-8 QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software QT_PLUGIN_PATH="$plugindir"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS LANGUAGE
mkdir -m 700 "$HOME" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME"
dbus-run-session --config-file="$PWD/tools/no-secrets-session.conf" -- bash -euc '
    ./elfvision configure-service &
    service=$!
    trap '\''kill -TERM "$service" 2>/dev/null || true; wait "$service" || true'\'' EXIT
    "$1"
' _ "$client"
