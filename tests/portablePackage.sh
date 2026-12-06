#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tools/pack-portable.sh
(cd dist && sha256sum --check SHA256SUMS.portable)
scratch=$(mktemp -d)
trap 'python3 -I -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$scratch"' EXIT
tar -xzf dist/elfvision-linux.tar.gz -C "$scratch"
export HOME="$scratch/home" XDG_CONFIG_HOME="$scratch/config" XDG_CACHE_HOME="$scratch/cache"
mkdir -p "$HOME"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
entry="$scratch/elfvision-linux/elfvision"
python3 -I "$scratch/elfvision-linux/tools/import-client-ids.py" --help >/dev/null
mkdir "$scratch/bin"
ln -s "$entry" "$scratch/bin/elfvision"
"$scratch/bin/elfvision" --help >/dev/null
"$entry" --demo refresh --json > "$scratch/demo.json"
"$entry" --demo status --json > "$scratch/status.json"
cmp "$scratch/demo.json" "$scratch/status.json"
"$entry" migrate --legacy-disabled --json > "$scratch/migrated.json"
test -s "$XDG_CONFIG_HOME/elfvision/profile.json"
printf '%s\n' 'PASS relocatable Linux package, headless Demo and profile migration'
