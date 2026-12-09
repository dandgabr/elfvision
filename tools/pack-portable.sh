#!/usr/bin/env bash
# Build a relocatable Linux terminal package. No installation or publication.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
output="$root/dist"
mkdir -p "$output"
exec 9>"$output/.portable.lock"
flock 9
stage=$(mktemp -d "$output/.portable.XXXXXXXX")
trap 'python3 -I -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$stage"' EXIT
package="$stage/elfvision-linux"
mkdir -p "$package"/{tools,lib,schemas,docs/contracts}
mkdir "$stage/source"
epoch=${SOURCE_DATE_EPOCH:-$(git log -1 --format=%ct)}
python3 -I tools/stage-package-source.py "$stage/source" '' \
    elfvision LICENSE README.md metadata.json schemas po \
    tools/{build.sh,i18n.sh,elfvision.js,elfvision-accounts.js,elfvision-tui.js,import-client-ids.py} \
    docs/contracts/{elfvision1.xml,snapshot-v1.schema.json,configuration-v1.xml,configuration-v1.md} \
    lib/{core,oauth,providers,services}
cd "$stage/source"
tools/build.sh >/dev/null
install -m 755 elfvision "$package/elfvision"
install -m 644 LICENSE README.md metadata.json "$package/"
install -m 644 tools/elfvision{,-accounts,-tui}.js tools/import-client-ids.py "$package/tools/"
install -m 644 docs/contracts/{elfvision1.xml,snapshot-v1.schema.json,configuration-v1.xml,configuration-v1.md} "$package/docs/contracts/"
install -m 644 schemas/gschemas.compiled schemas/*.gschema.xml "$package/schemas/"
while IFS= read -r -d '' source; do
    install -D -m 644 -- "$source" "$package/$source"
done < <(find lib/core lib/oauth lib/providers lib/services -type f \( -name '*.js' -o -name '*.css' \) -print0)
archive=elfvision-linux.tar.gz
tar --sort=name --mtime="@$epoch" --owner=0 --group=0 --numeric-owner -C "$stage" -cf - elfvision-linux |
    gzip -n > "$stage/$archive"
(cd "$stage" && sha256sum "$archive" > SHA256SUMS.portable)
mv -- "$stage/$archive" "$stage/SHA256SUMS.portable" "$output/"
printf 'built dist/%s\n' "$archive"
