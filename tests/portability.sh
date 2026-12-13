#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-demo}" in
    demo)
        scratch=$(mktemp -d)
        trap 'rm -rf -- "$scratch"' EXIT
        unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
        export XDG_CACHE_HOME="$scratch/cache" XDG_STATE_HOME="$scratch/state"
        export HOME="$scratch/home"
        mkdir -p "$HOME"
        ./elfvision --demo status --json > "$scratch/empty.json"
        test ! -e "$XDG_CACHE_HOME"
        test ! -e "$HOME/.local/state/elfvision"
        XDG_CACHE_HOME="$scratch/counted" gjs -m tests/demoRuntime.js
        ./elfvision --demo refresh --json > "$scratch/fresh.json"
        ./elfvision --demo status --json > "$scratch/cached.json"
        cmp "$scratch/fresh.json" "$scratch/cached.json"
        (
            flock --exclusive 9
            rc=0
            ./elfvision --demo refresh --json > "$scratch/busy.json" 2> "$scratch/busy.err" || rc=$?
            test "$rc" -eq 3
            test -s "$scratch/busy.err"
        ) 9>> "$HOME/.local/state/elfvision/profile.lock"
        ./elfvision --demo status --json > "$scratch/after-busy.json"
        cmp "$scratch/cached.json" "$scratch/after-busy.json"
        rc=0
        ./elfvision --demo invalid --json > "$scratch/invalid.json" 2> "$scratch/invalid.err" || rc=$?
        test "$rc" -eq 2
        test -s "$scratch/invalid.err"
        python3 - "$scratch" <<'PY'
import json
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
empty = json.loads((root / "empty.json").read_text())
fresh = json.loads((root / "fresh.json").read_text())
schema = json.loads(pathlib.Path("docs/contracts/snapshot-v1.schema.json").read_text())
connectors_schema = schema["properties"]["connectors"]
assert json.loads((root / "busy.json").read_text()) == {
    "schemaVersion": 1, "error": "profile_busy",
}
assert json.loads((root / "invalid.json").read_text()) == {
    "schemaVersion": 1, "error": "invalid_usage",
}
assert empty == {"schemaVersion": 1, "profile": "default", "mode": "demo", "connectors": []}
assert set(fresh) == set(schema["required"])
assert fresh["schemaVersion"] == schema["properties"]["schemaVersion"]["const"]
assert 0 < len(fresh["connectors"]) <= connectors_schema["maxItems"]
assert len({row["id"] for row in fresh["connectors"]}) == len(fresh["connectors"])
for row in fresh["connectors"]:
    assert row["state"] == "ok" and row["metrics"]
    assert row["fetchedAt"].endswith("Z")
    assert set(connectors_schema["items"]["required"]) <= set(row) <= set(connectors_schema["items"]["properties"])
    assert len(row["metrics"]) <= connectors_schema["items"]["properties"]["metrics"]["maxItems"]
PY
        printf '%s\n' 'PASS offline Demo collection and cache'
        ;;
    terminal)
        scratch=$(mktemp -d)
        trap 'rm -rf -- "$scratch"' EXIT
        unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
        export HOME="$scratch/home" XDG_CACHE_HOME="$scratch/cache" XDG_CONFIG_HOME="$scratch/config"
        mkdir -p "$HOME"
        python3 tests/tuiSmoke.py "$PWD"
        ;;
    ipc|configuration)
        scratch=$(mktemp -d)
        trap 'rm -rf -- "$scratch"' EXIT
        unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
        export HOME="$scratch/home" XDG_CACHE_HOME="$scratch/cache" XDG_RUNTIME_DIR="$scratch/runtime"
        mkdir -m 700 "$HOME" "$XDG_RUNTIME_DIR"
        export XDG_CONFIG_HOME="$scratch/config"
        test_script=tests/ipcSmoke.py
        if [ "$1" = configuration ]; then
            test_script=tests/configurationIpc.py
        fi
        dbus-run-session --config-file="$PWD/tools/no-secrets-session.conf" -- python3 "$test_script"
        ;;
    ownership)
        gjs -m tests/run.js 'profile lock'
        bash tests/disconnectDisk.sh
        ;;
    migration)
        tools/build.sh >/dev/null
        gjs -m tests/run.js 'portable profile'
        scratch=$(mktemp -d)
        trap 'rm -rf -- "$scratch"' EXIT
        mkdir "$scratch/home"
        export HOME="$scratch/home" GSETTINGS_BACKEND=memory
        unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
        XDG_CONFIG_HOME="$scratch/config-one" ./elfvision migrate --legacy-disabled --json > "$scratch/migrated.json"
        test -f "$scratch/config-one/elfvision/profile.json"
        XDG_CONFIG_HOME="$scratch/config-two" ./elfvision status --json > "$scratch/status.json"
        python3 - "$scratch" <<'PYTEST'
import json
import pathlib
import sys
root = pathlib.Path(sys.argv[1])
assert json.loads((root / 'migrated.json').read_text())['profile'] == json.loads((root / 'status.json').read_text())['profile']
PYTEST
        printf '%s\n' 'PASS canonical profile across different XDG_CONFIG_HOME'
        ;;
    credentials)
        gjs -m tests/run.js 'rotation journal'
        bash tests/disconnectSecrets.sh
        bash tests/secretSessionRestart.sh
        ;;
    benchmark)
        scratch=$(mktemp -d)
        trap 'rm -rf -- "$scratch"' EXIT
        unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
        export HOME="$scratch/home" XDG_CACHE_HOME="$scratch/cache" XDG_CONFIG_HOME="$scratch/config"
        mkdir -p "$HOME"
        gjs -m tests/portableBenchmark.js
        export XDG_RUNTIME_DIR="$scratch/runtime"
        mkdir -m 700 "$XDG_RUNTIME_DIR"
        dbus-run-session --config-file="$PWD/tools/no-secrets-session.conf" -- python3 tests/portableBenchResources.py
        ;;
    *)
        printf 'Unknown scenario: %s\n' "$1" >&2
        exit 2
        ;;
esac
