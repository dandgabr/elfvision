#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
plugindir=$(realpath "$1")
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export HOME="$scratch/home" XDG_RUNTIME_DIR="$scratch/runtime" XDG_CONFIG_HOME="$scratch/config"
export XDG_CACHE_HOME="$scratch/cache" XDG_DATA_HOME="$scratch/data" XDG_STATE_HOME="$scratch/state"
export QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software QT_PLUGIN_PATH="$plugindir"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
mkdir -m 700 "$HOME" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME"
dbus-run-session --config-file="$PWD/tools/no-secrets-session.conf" -- bash -euc '
    quote=$(printf "\047")
    check_applet() {
        local service_name=$1
        local owner
        for _ in {1..100}; do
            if owner=$(gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
                --method org.freedesktop.DBus.GetNameOwner "$service_name" 2>/dev/null); then
                break
            fi
            sleep .05
        done
        owner=$(cut -d "$quote" -f2 <<<"$owner")
        [[ "$owner" == :* ]] || { echo "No service owner: $service_name" >&2; return 1; }
        local log="$XDG_RUNTIME_DIR/dbus.log"
        stdbuf -oL dbus-monitor --session "type=${quote}method_call${quote},interface=${quote}io.github.dandgabr.Elfvision1${quote},member=${quote}GetSnapshot${quote}" > "$log" &
        local monitor=$!
        for _ in {1..100}; do
            test -s "$log" && break
            sleep .02
        done
        timeout 20 plasmawindowed io.github.dandgabr.elfvision > "$XDG_RUNTIME_DIR/applet.log" 2>&1 &
        local applet=$!
        for _ in {1..120}; do
            grep -Fq "destination=$owner " "$log" && break
            kill -0 "$applet" 2>/dev/null || break
            sleep .05
        done
        if ! grep -Fq "destination=$owner " "$log"; then
            cat "$XDG_RUNTIME_DIR/applet.log" "$log" >&2
            return 1
        fi
        kill -TERM "$applet"
        wait "$applet" || true
        kill -TERM "$monitor"
        wait "$monitor" || true
    }

    trap '\''jobs -pr | xargs -r kill 2>/dev/null || true'\'' EXIT
    ./elfvision --demo serve &
    service=$!
    check_applet io.github.dandgabr.Elfvision1.p00000000000000000000000000000000
    kill -TERM "$service"
    wait "$service"

    ./elfvision add codex >/dev/null
    profile=$(./elfvision status --json | python3 -c "import json, sys; print(json.load(sys.stdin)[\"profile\"])")
    ./elfvision serve &
    service=$!
    check_applet "io.github.dandgabr.Elfvision1.p${profile//-/}"
    kill -TERM "$service"
    wait "$service"
'
echo 'PASS installed Plasma applet follows the configuration service to read Demo and Live snapshots'
