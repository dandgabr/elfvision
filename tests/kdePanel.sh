#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
client=$(realpath "$1")
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export HOME="$scratch/home" XDG_RUNTIME_DIR="$scratch/runtime" XDG_CONFIG_HOME="$scratch/config"
export XDG_CACHE_HOME="$scratch/cache" XDG_DATA_HOME="$scratch/data" XDG_STATE_HOME="$scratch/state"
mkdir -m 700 "$HOME" "$XDG_RUNTIME_DIR"
dbus-run-session --config-file="$PWD/tools/no-secrets-session.conf" -- bash -euc '
    client=$1
    wait_owner() {
        local name=$1
        for _ in {1..120}; do
            if gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
                --method org.freedesktop.DBus.NameHasOwner "$name" | grep -q true; then
                return
            fi
            sleep 0.05
        done
        echo "D-Bus owner not ready: $name" >&2
        return 1
    }
    stop() {
        kill -TERM "$service"
        wait "$service"
    }
    trap '\''jobs -pr | xargs -r kill 2>/dev/null || true'\'' EXIT
    demo=io.github.dandgabr.Elfvision1.p00000000000000000000000000000000
    "$client" absent

    gjs -m tests/ipcDelayed.js incompatible &
    service=$!
    wait_owner "$demo"
    "$client" incompatible
    stop

    gjs -m tests/ipcDelayed.js kde-delay &
    service=$!
    wait_owner "$demo"
    "$client" delayed
    stop

    ./elfvision --demo serve &
    service=$!
    wait_owner "$demo"
    "$client" demo
    "$client" restart >"$XDG_RUNTIME_DIR/client.log" &
    watcher=$!
    wait_state() {
        for _ in {1..100}; do
            grep -qx "$1" "$XDG_RUNTIME_DIR/client.log" && return
            kill -0 "$watcher" 2>/dev/null || break
            sleep .025
        done
        echo "Client did not report $1" >&2
        return 1
    }
    wait_state READY
    stop
    wait_state LOST
    ./elfvision --demo serve &
    service=$!
    wait "$watcher"
    stop

    ./elfvision add codex >/dev/null
    profile=$(./elfvision status --json | python3 -c "import json, sys; print(json.load(sys.stdin)[\"profile\"])")
    ./elfvision serve &
    service=$!
    wait_owner "io.github.dandgabr.Elfvision1.p${profile//-/}"
    "$client" live "$profile"
    stop
' _ "$client"
echo 'PASS Qt D-Bus client: absent service, incompatible version, delayed snapshot, owner restart, Demo and Live refresh'
