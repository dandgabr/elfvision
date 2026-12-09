#!/usr/bin/env bash
# Build Elfvision's GNOME Shell extension package (a ZIP) in dist/:
#
#   tools/pack.sh
#
# gnome-extensions pack takes extension.js, prefs.js, metadata.json, the schema and the
# translations by itself; everything else the extension needs at run time is added here.
# Tests, development tools and hooks are left out. Install the result with
#   gnome-extensions install --force dist/elfvision-gnome.shell-extension.zip
# and then log out and in (the shell loads extensions at login on Wayland).
set -euo pipefail

cd "$(dirname "$0")/.."

root="$PWD"
output="${ELFVISION_PACKAGE_OUTPUT:-$root/dist}"
mkdir -p -- "$output"
output="$(realpath -- "$output")"
stage="$(mktemp -d "$output/.gnome.XXXXXXXX")"
trap 'python3 -I -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$stage"' EXIT
mkdir -p "$stage/source" "$stage/output"
python3 -I tools/stage-package-source.py "$stage/source" "${ELFVISION_PACKAGE_COMMIT:-}" \
    extension.js prefs.js metadata.json schemas po lib icons themes licenses LICENSE \
    tools/{build.sh,i18n.sh,import-client-ids.py,elfvision.js,elfvision-accounts.js,elfvision-tui.js} \
    docs/contracts/{elfvision1.xml,snapshot-v1.schema.json,configuration-v1.xml}
cd "$stage/source"

uuid="$(python3 -I -c 'import json;print(json.load(open("metadata.json"))["uuid"])')"
domain="$(python3 -I -c 'import json;print(json.load(open("metadata.json"))["gettext-domain"])')"
schema="$(python3 -I -c 'import json;print(json.load(open("metadata.json"))["settings-schema"])')"

tools/build.sh >/dev/null
gnome-extensions pack --force --quiet \
    --gettext-domain="$domain" \
    --podir=po \
    --schema="schemas/$schema.gschema.xml" \
    --extra-source=lib \
    --extra-source=icons \
    --extra-source=themes \
    --extra-source=licenses \
    --extra-source=LICENSE \
    --out-dir="$stage/output" \
    .

# GNOME names its intermediate archive after the persistent installation UUID.
# The public artifact uses the product name without changing account identity.
archive="elfvision-gnome.shell-extension.zip"
zip="$stage/output/$archive"
mv -- "$stage/output/$uuid.shell-extension.zip" "$zip"
# The preferences service launcher and its public wire contracts keep their relative paths.
zip -q "$zip" tools/{import-client-ids.py,elfvision.js,elfvision-accounts.js,elfvision-tui.js} \
    docs/contracts/{elfvision1.xml,snapshot-v1.schema.json,configuration-v1.xml} schemas/gschemas.compiled
# The archive must hold what the extension imports at run time and nothing from development.
listing="$(unzip -Z1 "$zip")"
missing=0
for required in metadata.json extension.js prefs.js lib/core/theme.template.css tools/import-client-ids.py \
    tools/elfvision.js docs/contracts/configuration-v1.xml licenses/fonts/inter-OFL.txt locale/pt_BR/LC_MESSAGES/gnome-ai-quota.mo "schemas/${schema}.gschema.xml" schemas/gschemas.compiled LICENSE; do
    if ! grep -qxF -- "$required" <<<"$listing"; then
        echo "pack: missing from the archive: $required" >&2
        missing=1
    fi
done
if grep -vE '^docs/contracts/(elfvision1\.xml|snapshot-v1\.schema\.json|configuration-v1\.xml)$' <<<"$listing" |
    grep -E '(^|/)(tests|docs|\.git|__pycache__|node_modules)/|\.test\.js$|\.po$|\.pot$' >&2; then
    echo "pack: development files are in the archive" >&2
    missing=1
fi
[ "$missing" -eq 0 ] || exit 1
# What is inside, in one line per folder, so a missing piece is easy to see.
unzip -Z1 "$zip" | sed 's#/[^/]*$##' | sort | uniq -c
mv -- "$zip" "$output/$archive"
printf 'built %s\n' "$output/$archive"
