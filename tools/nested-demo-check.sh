#!/usr/bin/env bash
# Called by nested-shell.sh after the extension is enabled on the private bus.
set -euo pipefail
[[ "$DBUS_SESSION_BUS_ADDRESS" == "unix:path=$WORK/runtime/"* && "$XDG_RUNTIME_DIR" == "$WORK/runtime" ]]
name=io.github.dandgabr.Elfvision1.p00000000000000000000000000000000
panel='Main.panel.statusArea[GLib.getenv("UUID")]'
service=
cleanup() {
    if [[ -n "$service" ]]; then
        kill -TERM "$service" 2>/dev/null || true
        wait "$service" || true
    fi
}
trap cleanup EXIT

shell_eval() {
    gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
        --method org.gnome.Shell.Eval --timeout 1 "$1"
}
wait_for() {
    local predicate=$1 message=$2 deadline=$((SECONDS + 15))
    until [[ $(shell_eval "Boolean($predicate)") == "(true, 'true')" ]]; do
        if ((SECONDS >= deadline)); then echo "FAIL $message" >&2; return 1; fi
        sleep .1
    done
    printf 'PASS %s\n' "$message"
}
owner() {
    gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
        --method org.freedesktop.DBus.NameHasOwner "$name"
}
start_service() {
    "$ROOT_FOR_BUS/elfvision" --demo serve >>"$WORK/demo-service.log" 2>&1 &
    service=$!
}
stop_service() {
    kill -TERM "$service"
    wait "$service"
    service=
    [[ $(owner) == '(false,)' ]]
}

wait_for "$panel?._controller.state === 'service_absent' &&
    $panel._updated.text.includes($panel._t.gettext('Service stopped. Open Account setup to start it.'))" 'Panel reports the stopped Demo service'
[[ $(owner) == '(false,)' ]]
echo 'PASS Opening the extension leaves the Demo service stopped'
start_service
wait_for "$panel._controller.state === 'ready' && $panel._cards.size > 0 &&
    $panel._controller.snapshots().some(row => row.metrics.length > 0) &&
    $panel._updated.text.includes($panel._t.gettext('Demo data (made up)'))" 'Demo metrics and the Demo footer reach the popup'
shell_eval "$panel._controller.refresh(); true" >/dev/null
wait_for "['accepted', 'grouped', 'limited'].includes($panel._controller.receipt) &&
    ['Refresh requested.', 'Refresh already requested.', 'Refresh limited. Try again shortly.']
        .some(text => $panel._updated.text.includes($panel._t.gettext(text)))" 'Refresh returns a receipt in the popup footer'
stop_service
wait_for "$panel._controller.state === 'service_absent' && $panel._controller.snapshots().length > 0 &&
    $panel._controller.snapshots().every(row => row.source.kind === 'stale') &&
    [...$panel._cards.values()].some(card => card.has_style_class_name('gaq-stale') && card._hero.text.startsWith('~'))" \
    'Service stop releases its name and the popup marks retained values stale'
start_service
wait_for "$panel._controller.state === 'ready' &&
    $panel._controller.snapshots().some(row => row.source.kind === 'fresh') &&
    [...$panel._cards.values()].some(card => !card.has_style_class_name('gaq-stale') && card._hero.text && !card._hero.text.startsWith('~'))" \
    'Service restart restores fresh values in the popup'

shell_eval "$(cat "$ROOT_FOR_BUS/tools/nested-demo-visual.js")" >/dev/null
wait_for 'global.elfvisionDevKitVisual?.finished' 'Visual assertions finished'
result=$(shell_eval 'if (global.elfvisionDevKitVisual.error) throw new Error(global.elfvisionDevKitVisual.error); "ELFVISION_VISUAL_OK"')
[[ "$result" == *ELFVISION_VISUAL_OK* ]] || { echo "$result" >&2; exit 1; }
cat "$WORK/captures/visual.json"
printf '\n'
stop_service
echo 'PASS Final exit released the Demo D-Bus name'
# Launch the preferences test on the nested socket and share only its private settings.
for socket in "$XDG_RUNTIME_DIR"/wayland-*; do
    if [[ -S "$socket" ]]; then
        WAYLAND_DISPLAY="$socket" GAQ_TEST_SCRATCH="$WORK" GAQ_DEVKIT_PREFS=1 \
            GI_TYPELIB_PATH=/usr/lib64/gnome-shell/girepository-1.0 \
            timeout 30 gjs -m "$ROOT_FOR_BUS/tests/prefsStartup.js"
        wait_for "$panel._position === 'right' && Main.panel._rightBox.contains($panel)" \
            'Preferences moved the indicator to the right box'
        exit
    fi
done
echo 'Nested Wayland socket unavailable for Preferences' >&2
exit 1
