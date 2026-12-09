#!/usr/bin/env bash
# Extract the strings owned by the Plasma widget, including native notifications.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."

LC_ALL=C.UTF-8 xgettext --language=JavaScript --from-code=UTF-8 --no-wrap \
    --keyword=i18n --keyword=i18nc:1c,2 --keyword=i18np:1,2 --keyword=i18nd:2 \
    --package-name=Elfvision --output="${1:--}" ./*.qml ./*.mjs ./*.cpp
