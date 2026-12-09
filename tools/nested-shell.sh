#!/usr/bin/env bash
# Try the extension in a nested GNOME Shell window on your desktop, without
# touching your real session, settings or top bar. Needs the mutter-devkit
# package (sudo dnf install mutter-devkit).
#
#   tools/nested-shell.sh [prefs]
#   tools/nested-shell.sh --check
#   tools/nested-shell.sh --check-demo       # run the Demo cycle and capture the popup
#   tools/nested-shell.sh --demo-service     # keep the Demo window open for inspection
#
# GAQ_DEVKIT_SIZE sets the nested monitor dimensions (default 1280x800).
# GAQ_EXPORT_DIR optionally exports captures after an automated Demo check.
# Set LOG to export the private shell log after the session exits.
#
# The window is a throwaway session with private settings. The extension is
# enabled for you; with "prefs" the preferences window opens too. Close the
# window (or press Ctrl+C here) to end it.
set -euo pipefail

if [[ ${DATA_SOURCE:-demo} != demo ]]; then
    echo "DATA_SOURCE must be demo in graphical test sessions" >&2
    exit 1
fi

mode=${1:-}
case "$mode" in
    ''|prefs|--check|--check-demo|--demo-service) ;;
    *) echo "Unknown nested Shell mode: $mode" >&2; exit 2 ;;
esac
size=${GAQ_DEVKIT_SIZE:-1280x800}
[[ "$size" =~ ^[0-9]{3,4}x[0-9]{3,4}$ ]] || { echo "GAQ_DEVKIT_SIZE must be WIDTHxHEIGHT" >&2; exit 2; }

root="$(cd "$(dirname "$0")/.." && pwd)"
[ -x /usr/libexec/mutter-devkit ] || { echo "mutter-devkit is missing: sudo dnf install mutter-devkit" >&2; exit 1; }
"$root/tools/build.sh" >/dev/null
uuid="$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["uuid"])' "$root/metadata.json")"
# Preserve only the parent compositor socket before isolating runtime sockets.
parent_runtime="${XDG_RUNTIME_DIR:-}"
parent_wayland="${WAYLAND_DISPLAY:-}"
if [ -n "$parent_wayland" ] && [[ "$parent_wayland" != /* ]]; then
    [ -n "$parent_runtime" ] || { echo "Relative WAYLAND_DISPLAY requires XDG_RUNTIME_DIR" >&2; exit 1; }
    parent_wayland="$parent_runtime/$parent_wayland"
fi
[ -n "$parent_wayland" ] && [ -S "$parent_wayland" ] || { echo 'WAYLAND_DISPLAY must identify a Wayland socket' >&2; exit 1; }
command -v wireplumber >/dev/null || { echo 'WirePlumber is required for the private DevKit monitor' >&2; exit 1; }
command -v bwrap >/dev/null || { echo 'bwrap is required for graphical isolation' >&2; exit 1; }
work="$(mktemp -d)"
dbus-uuidgen > "$work/machine-id"
# Removed on every way out, a signal included: the folder can hold a copy of the client ids.
# shellcheck source=tools/private-session-cleanup.sh
source "$root/tools/private-session-cleanup.sh"
sandbox_pid=
cleanup() {
    if [[ -n "$sandbox_pid" ]]; then
        kill -TERM "$sandbox_pid" 2>/dev/null || true
        wait "$sandbox_pid" || true
    fi
    cleanup_private_session "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p "$work/data/gnome-shell/extensions"
ln -s "$root" "$work/data/gnome-shell/extensions/$uuid"

mkdir -m 700 "$work/runtime"
export XDG_RUNTIME_DIR="$work/runtime"
# The parent socket is mounted at a fixed path inside the sandbox.
mkdir -m 700 "$work/home"
export HOME="$work/home"
export XDG_DATA_HOME="$work/data" XDG_CONFIG_HOME="$work/config" XDG_CACHE_HOME="$work/cache"
export XDG_STATE_HOME="$work/state" GIO_USE_VFS=local
# A file backend, not "memory": the preferences window is another process and
# must share the settings with the shell.
GSETTINGS_BACKEND=keyfile GSETTINGS_SCHEMA_DIR="$root/schemas" \
    gsettings set org.gnome.shell.extensions.gnome-ai-quota data-source demo
mkdir -m 700 "$work/captures"
export WORK="$work" GSETTINGS_BACKEND=keyfile GTK_A11Y=none UUID="$uuid" OPEN_PREFS="$mode"

# This UI-only session blocks Secret Service; do not test sign-in here.
unset GNOME_KEYRING_CONTROL SSH_AUTH_SOCK AT_SPI_BUS_ADDRESS
export ROOT_FOR_BUS="$root"
status=0
bwrap --die-with-parent --unshare-all --ro-bind /usr /usr \
    --symlink usr/lib64 /lib64 --symlink usr/lib /lib --symlink usr/bin /bin \
    --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run \
    --ro-bind /etc/passwd /etc/passwd --ro-bind /etc/group /etc/group --ro-bind /etc/fonts /etc/fonts \
    --ro-bind "$work/machine-id" /etc/machine-id --ro-bind "$work/machine-id" /var/lib/dbus/machine-id \
    --ro-bind "$root" "$root" --bind "$work" "$work" \
    --ro-bind "$parent_wayland" /run/parent-wayland --chdir "$root" \
    env -i PATH=/usr/bin:/bin HOME="$HOME" XDG_DATA_HOME="$XDG_DATA_HOME" \
    XDG_CONFIG_HOME="$XDG_CONFIG_HOME" XDG_CACHE_HOME="$XDG_CACHE_HOME" \
    XDG_STATE_HOME="$XDG_STATE_HOME" XDG_RUNTIME_DIR="$XDG_RUNTIME_DIR" \
    WAYLAND_DISPLAY=/run/parent-wayland GIO_USE_VFS=local GSETTINGS_BACKEND=keyfile \
    GTK_A11Y=none GSK_RENDERER=cairo WORK="$WORK" UUID="$UUID" OPEN_PREFS="$OPEN_PREFS" ROOT_FOR_BUS="$ROOT_FOR_BUS" GAQ_DEVKIT_SIZE="$size" \
    __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/50_mesa.json \
    dbus-run-session --config-file="$root/tools/no-secrets-session.conf" -- bash -c '
    set -euo pipefail
    # Use a separate bus with no activation directories, never the host system bus.
    export DBUS_SYSTEM_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/system-bus"
    dbus-daemon --nofork --config-file="$ROOT_FOR_BUS/tools/no-secrets-session.conf" \
        --address="$DBUS_SYSTEM_BUS_ADDRESS" >"$XDG_RUNTIME_DIR/system-bus.log" 2>&1 &
    system_bus=$!
    trap '\''jobs -pr | xargs -r kill 2>/dev/null || true; wait 2>/dev/null || true'\'' EXIT
    for _ in $(seq 1 100); do
        [ -S "$XDG_RUNTIME_DIR/system-bus" ] && break
        kill -0 "$system_bus" 2>/dev/null || { cat "$XDG_RUNTIME_DIR/system-bus.log" >&2; exit 1; }
        sleep 0.02
    done
    [ -S "$XDG_RUNTIME_DIR/system-bus" ] || { echo "private system bus unavailable" >&2; exit 1; }
    trap '\''jobs -pr | xargs -r kill 2>/dev/null || true; wait 2>/dev/null || true'\'' EXIT
    pipewire >"$WORK/pipewire.log" 2>&1 &
    for _ in $(seq 1 100); do
        [ -S "$XDG_RUNTIME_DIR/pipewire-0" ] && break
        sleep 0.02
    done
    [ -S "$XDG_RUNTIME_DIR/pipewire-0" ] || { cat "$WORK/pipewire.log" >&2; exit 1; }
    wireplumber --profile=policy >"$WORK/wireplumber.log" 2>&1 &
    # These Demo fixtures explicitly manage the isolated broker.
    if [ "$OPEN_PREFS" = --demo-service ] || [ "$OPEN_PREFS" = --check-demo ]; then
        mkdir -p "$WORK/bin"
        printf "%s\n" "#!/bin/sh" "if [ \"\$2\" = show ]; then echo loaded; exit 0; fi" "exit 1" >"$WORK/bin/systemctl"
        chmod +x "$WORK/bin/systemctl"
        export PATH="$WORK/bin:$PATH"
    fi
    gnome-shell --devkit --devkit-args="--monitor-size=$GAQ_DEVKIT_SIZE" --wayland --unsafe-mode >"$WORK/shell.log" 2>&1 &
    shell=$!
    for _ in $(seq 1 60); do
        sleep 0.5
        kill -0 "$shell" 2>/dev/null || { cat "$WORK/shell.log" >&2; exit 1; }
        gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
            --method org.gnome.Shell.Extensions.ListExtensions >/dev/null 2>&1 && break
    done
    enabled="$(gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
        --method org.gnome.Shell.Extensions.EnableExtension "$UUID")"
    [ "$enabled" = "(true,)" ] || { echo "EnableExtension failed: $enabled" >&2; exit 1; }
    if [ "$OPEN_PREFS" = --check-demo ]; then
        bash "$ROOT_FOR_BUS/tools/nested-demo-check.sh"
        exit
    elif [ "$OPEN_PREFS" = --demo-service ]; then
        "$ROOT_FOR_BUS/elfvision" --demo serve >"$WORK/demo-service.log" 2>&1 &
        service=$!
        wait "$shell"
        kill -TERM "$service" 2>/dev/null || true
        wait "$service"
        exit
    elif [ "$OPEN_PREFS" = --check ]; then
        quote="$(printf "\047")"
        for _ in $(seq 1 40); do
            info="$(gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
                --method org.gnome.Shell.Extensions.GetExtensionInfo "$UUID")"
            if [[ "$info" == *"${quote}state${quote}: <1.0>"* && "$info" == *"${quote}error${quote}: <${quote}${quote}>"* ]]; then
                printf "%s\n" "$info"
                exit 0
            fi
            sleep 0.1
        done
        printf "%s\n" "$info" >&2
        exit 1
    elif [ "$OPEN_PREFS" = prefs ]; then
        sleep 2
        gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
            --method org.gnome.Shell.Extensions.OpenExtensionPrefs "$UUID" "" "{}" >/dev/null
    fi
    wait "$shell"
' &
sandbox_pid=$!
wait "$sandbox_pid" || status=$?
sandbox_pid=
export_dir=
if [[ -n ${GAQ_EXPORT_DIR:-} ]]; then
    mkdir -p -- "$GAQ_EXPORT_DIR"
    export_dir=$(mktemp -d "$GAQ_EXPORT_DIR/run.XXXXXXXX")
    printf 'DevKit artifacts: %s\n' "$export_dir"
fi
python3 -I "$root/tools/export-private-artifacts.py" "$work" "${LOG:-}" "$export_dir" --status "$status" || exit 1
if ((status)); then
    printf 'Nested GNOME Shell exited with status %d\n' "$status" >&2
fi
exit "$status"
