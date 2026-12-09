#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tools/pack-portable.sh
(cd dist && sha256sum --check SHA256SUMS.portable)
scratch=$(mktemp -d)
trap 'python3 -I -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$scratch"' EXIT
tar -xzf dist/elfvision-linux.tar.gz -C "$scratch"
export HOME="$scratch/home" XDG_CONFIG_HOME="$scratch/config" XDG_CACHE_HOME="$scratch/cache"
export XDG_RUNTIME_DIR="$scratch/runtime" XDG_DATA_HOME="$scratch/data" XDG_STATE_HOME="$scratch/state"
mkdir -m 700 "$HOME" "$XDG_RUNTIME_DIR"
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

dbus-run-session --config-file="$PWD/tools/no-secrets-session.conf" -- \
    python3 -I - "$entry" "$scratch/migrated.json" <<'PY'
import ast
import json
from pathlib import Path
import subprocess
import sys
import time

entry = Path(sys.argv[1])
migrated = json.loads(Path(sys.argv[2]).read_text())
name = 'io.github.dandgabr.Elfvision.Config1'
command = ['gdbus', 'call', '--session', '--dest', name, '--object-path',
           '/io/github/dandgabr/Elfvision/Config1', '--method']

with subprocess.Popen([entry, 'configure-service'], cwd=entry.parent, stdout=subprocess.DEVNULL) as host:
    try:
        deadline = time.monotonic() + 5
        while True:
            result = subprocess.run(command + [f'{name}.GetCapabilities'],
                                    capture_output=True, text=True, timeout=3)
            if result.returncode == 0:
                break
            if host.poll() is not None or time.monotonic() >= deadline:
                raise AssertionError(f'Packaged configuration service did not start: {result.stderr.strip()}')
            time.sleep(0.05)
        capabilities = json.loads(ast.literal_eval(result.stdout.strip())[0])
        assert capabilities['schemaVersion'] == 1, capabilities
        assert capabilities['input'] is True and capabilities['monitor'] is True, capabilities
        output = subprocess.check_output(command + [f'{name}.GetConfiguration'], text=True, timeout=3)
        config = json.loads(ast.literal_eval(output.strip())[0])
        assert config['schemaVersion'] == 1 and config['mode'] is None, config
        assert config['profile'] and config['profile'] == migrated['profile'], config
    finally:
        if host.poll() is None:
            host.terminate()
            try:
                host.wait(timeout=3)
            except subprocess.TimeoutExpired:
                host.kill()
                raise
PY
printf '%s\n' 'PASS packaged Configuration v1 reads the migrated profile on a private bus'
