#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export TEST_BWRAP
TEST_BWRAP=$(command -v bwrap)
mkdir "$work/bin"
cat >"$work/bin/bwrap" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
opts=()
while [[ $1 != --chdir ]]; do
    opts+=("$1")
    shift
done
exec "$TEST_BWRAP" "${opts[@]}" \
    --ro-bind /usr/bin/ibus-daemon /run/test-ibus-daemon \
    --ro-bind "$(dirname "$0")/ibus-daemon" /usr/bin/ibus-daemon "$@"
SH
cat >"$work/bin/ibus-daemon" <<'SH'
#!/usr/bin/env bash
sleep 6
exec /run/test-ibus-daemon "$@"
SH
chmod +x "$work/bin/bwrap" "$work/bin/ibus-daemon"

if ! PATH="$work/bin:$PATH" SKIP_ENABLE=1 LOG="$work/shell.log" \
    timeout 45 tools/headless-shell.sh sleep:3 >"$work/result" 2>&1; then
    cat "$work/result" >&2
    exit 1
fi
if grep -E 'IBUS-CRITICAL|Unable to load /var/lib/dbus/machine-id' "$work/shell.log"; then
    echo 'Private shell has a broken IBus session' >&2
    exit 1
fi
echo 'Private shell IBus baseline passed'
