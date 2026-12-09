#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
client=$(realpath "$1")
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export HOME="$scratch/home" XDG_RUNTIME_DIR="$scratch/runtime" XDG_CONFIG_HOME="$scratch/config"
export XDG_CACHE_HOME="$scratch/cache" XDG_DATA_HOME="$scratch/data" XDG_STATE_HOME="$scratch/state"
mkdir -m 700 "$HOME" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME"
mkdir -m 700 "$scratch/bin"
cat > "$scratch/bin/elfvision" <<'EOF_LAUNCH'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$XDG_RUNTIME_DIR/launch"
EOF_LAUNCH
chmod +x "$scratch/bin/elfvision"
export PATH="$scratch/bin:$PATH"
dbus-run-session --config-file="$PWD/tools/no-secrets-session.conf" -- bash -euc '
    "$1" absent
    test ! -e "$XDG_RUNTIME_DIR/launch"
    "$1" launch
    for _ in {1..100}; do
        grep -xqF configure-service "$XDG_RUNTIME_DIR/launch" 2>/dev/null && break
        sleep .025
    done
    grep -xqF configure-service "$XDG_RUNTIME_DIR/launch"

    trap '\''jobs -pr | xargs -r kill 2>/dev/null || true'\'' EXIT
    gjs -m tests/kdeConfigMock.js &
    for _ in {1..100}; do
        if gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
            --method org.freedesktop.DBus.NameHasOwner io.github.dandgabr.Elfvision.Config1 | grep -q true; then
            break
        fi
        sleep .05
    done
    mock=$!
    "$1" operations
    for _ in {1..100}; do
        test -e "$XDG_RUNTIME_DIR/cancelled" && break
        sleep .025
    done
    test -e "$XDG_RUNTIME_DIR/cancelled" || {
        echo "The service did not receive cancellation when the preferences closed" >&2
        exit 1
    }
    "$1" late-begin
    kill -TERM "$mock"
    wait "$mock" || true

    ./elfvision configure-service &
    "$1" real
' _ "$client"
