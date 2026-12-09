#!/usr/bin/env bash
# Build user-installable desktop bundles and their checksums from one source tree.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
umask 022

source_commit=${ELFVISION_PACKAGE_COMMIT:-}
output=${ELFVISION_PACKAGE_OUTPUT:-"$PWD/dist"}
mkdir -p -- "$output"
output=$(realpath -- "$output")
stage=$(mktemp -d "$output/.desktops.XXXXXXXX")
trap 'python3 -I -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$stage"' EXIT
mkdir -p "$stage/packaging"
python3 -I tools/stage-package-source.py "$stage/packaging" "$source_commit" \
    metadata.json desktop/kde/metadata.json LICENSE tools/install-{gnome,kde}.sh tools/deploy-kde-install.py

version=$(python3 -I - "$stage/packaging" <<'PY'
import json
from pathlib import Path
import re
import sys

source = Path(sys.argv[1])
gnome = json.loads((source / 'metadata.json').read_text())['version-name']
plasma = json.loads((source / 'desktop/kde/metadata.json').read_text())['KPlugin']['Version']
if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', gnome) or plasma != gnome:
    sys.exit('Desktop bundle versions must match and use MAJOR.MINOR.PATCH')
print(gnome)
PY
)

gnome="elfvision-gnome-v$version"
kde="elfvision-kde-v$version"
mkdir -p "$stage/$gnome" "$stage/$kde/source"
install -m 755 "$stage/packaging/tools/install-gnome.sh" "$stage/$gnome/install.sh"
install -m 755 "$stage/packaging/tools/install-kde.sh" "$stage/$kde/install.sh"
install -m 644 "$stage/packaging/tools/deploy-kde-install.py" "$stage/$kde/deploy-kde-install.py"
install -m 644 "$stage/packaging/LICENSE" "$stage/$gnome/LICENSE"
install -m 644 "$stage/packaging/LICENSE" "$stage/$kde/LICENSE"

# Reuse the native GNOME packer and provide the same pinned tree to both targets.
epoch=$(git log -1 --format=%ct "${source_commit:-HEAD}")
epoch=${SOURCE_DATE_EPOCH:-$epoch}
[[ "$epoch" =~ ^[0-9]+$ ]] || { echo 'Invalid SOURCE_DATE_EPOCH' >&2; exit 1; }
SOURCE_DATE_EPOCH="$epoch" ELFVISION_PACKAGE_OUTPUT="$stage/$gnome" tools/pack.sh
# GNOME's packer can stamp files with the build time. Normalize ZIP metadata
# before creating the checksummed desktop bundle.
python3 -I - "$stage/$gnome/elfvision-gnome.shell-extension.zip" "$epoch" <<'PY'
from datetime import datetime, timezone
from pathlib import Path
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

path = Path(sys.argv[1])
timestamp = datetime.fromtimestamp(max(int(sys.argv[2]), 315532800), timezone.utc).timetuple()[:6]
normalized = path.with_suffix('.normalized')
with ZipFile(path) as original, ZipFile(normalized, 'w', compression=ZIP_DEFLATED) as output:
    for source in sorted(original.infolist(), key=lambda entry: entry.filename):
        entry = ZipInfo(source.filename, timestamp)
        entry.create_system = 3
        entry.external_attr = source.external_attr
        entry.compress_type = source.compress_type
        output.writestr(entry, original.read(source))
normalized.replace(path)
PY
python3 -I tools/stage-package-source.py "$stage/$kde/source" "$source_commit" \
    LICENSE desktop/kde icons lib/{core,oauth,providers,services} licenses/fonts schemas themes/builtin elfvision \
    tools/{elfvision.js,elfvision-accounts.js,elfvision-tui.js,import-client-ids.py} \
    docs/contracts/{elfvision1.xml,snapshot-v1.schema.json,configuration-v1.xml}
for archive in "$gnome" "$kde"; do
    tar --sort=name --mtime="@$epoch" --owner=0 --group=0 --numeric-owner \
        -C "$stage" -cf - "$archive" | gzip -n >"$stage/$archive.tar.gz"
done
(
    cd "$stage"
    sha256sum "$gnome.tar.gz" "$kde.tar.gz" > SHA256SUMS.desktop
)
mv -- "$stage/$gnome.tar.gz" "$stage/$kde.tar.gz" "$stage/SHA256SUMS.desktop" "$output/"
printf 'Built %s and %s\n' "$output/$gnome.tar.gz" "$output/$kde.tar.gz"
