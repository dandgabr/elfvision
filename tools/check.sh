#!/usr/bin/env bash
# Everything that can be checked without a graphical session, in one command:
#
#   tools/check.sh
#
# It runs the unit tests, the syntax of every script, the schemas, the translation catalogs
# (compiles, placeholders agree, the template is in step with the code) and whitespace.
# The shell scripts are linted when ShellCheck is installed. Exit status is 0 only when every step passed.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
failed=0
skipped=()
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT

step() {
    local name="$1"
    shift
    printf '== %s\n' "$name"
    if ! "$@"; then
        printf 'FAILED: %s\n' "$name" >&2
        failed=1
    fi
}

# A step that cannot run here says so at the end: a skipped check is not a passed one.
# GAQ_REQUIRE_ALL=1 (a release machine, CI) turns any skip into a failure.
skip() {
    echo "($1: skipped)"
    skipped+=("$1")
}

syntax() {
    local file
    for file in tools/*.sh tests/*.sh .githooks/pre-commit; do
        bash -n "$file" || return 1
    done
    for file in tools/*.py; do
        python3 -I -c "import ast, sys; ast.parse(open(sys.argv[1]).read())" "$file" || return 1
    done
}

lint() {
    if ! command -v shellcheck >/dev/null 2>&1; then
        skip "shellcheck"
        return 0
    fi
    shellcheck -S warning tools/*.sh tests/*.sh .githooks/pre-commit
}

js_lint() {
    if [ ! -x node_modules/.bin/eslint ]; then
        skip "eslint (run npm ci --ignore-scripts)"
        return 0
    fi
    npm run lint
}

template_in_step() {
    local sources
    mapfile -t sources < <(find extension.js prefs.js lib -name '*.js' | sort)
    xgettext --from-code=UTF-8 --language=JavaScript \
        --keyword=gettext --keyword=ngettext:1,2 --keyword=pgettext:1c,2 \
        --sort-by-file -o "$scratch/check.pot" "${sources[@]}" 2>/dev/null || return 1
    diff <(grep -E '^msg(id|ctxt|id_plural)' po/gnome-ai-quota.pot) \
         <(grep -E '^msg(id|ctxt|id_plural)' "$scratch/check.pot") >/dev/null \
        || { echo "po/gnome-ai-quota.pot is out of date: run tools/i18n.sh extract"; return 1; }
}

catalogs() {
    local po
    for po in po/*.po; do
        msgfmt --check -o /dev/null "$po" || return 1
    done
    python3 -I tools/check-po.py po/*.po
}

# Some tests read the compiled schema and the catalogs, which are not in the repository: build them first,
# so a new setting is not tested against an old file.
# The interface modules need the shell to be imported, so the unit tests never load them: a syntax
# error in one (a name declared twice) would only show when the extension fails to enable.
js_syntax() {
    command -v node >/dev/null 2>&1 || { skip "javascript syntax (node)"; return 0; }
    local file status=0
    while IFS= read -r file; do
        node --input-type=module --check < "$file" 2>&1 | sed "s|^|$file: |" | head -3
        [ "${PIPESTATUS[0]}" -eq 0 ] || status=1
    done < <(find extension.js prefs.js lib -name '*.js' | sort)
    return "$status"
}

# The surest test that the extension loads: enable it in a real (headless) shell and read its state. The
# unit tests cannot import the interface modules, and a name that is not defined or declared twice shows
# only here.
shell_loads() {
    if ! command -v gnome-shell >/dev/null 2>&1 || ! command -v dbus-run-session >/dev/null 2>&1; then
        skip "extension enables in a shell (gnome-shell, dbus-run-session)"
        return 0
    fi
    local out
    if ! out="$(GAQ_TEST_LIVE_STARTUP=1 timeout 120 tools/headless-shell.sh 2>&1)"; then
        printf '%s\n' "$out" >&2
        return 1
    fi
    if grep -q "'state': <1.0>" <<<"$out" && grep -q "'error': <''>" <<<"$out"; then
        return 0
    fi
    grep -E "'(state|error)'|Error" <<<"$out" | head -5
    return 1
}

synthetic_oauth() {
    if [ ! -x /usr/libexec/oo7-daemon ]; then
        skip "synthetic OAuth (oo7 backend unavailable)"
        return 0
    fi
    GAQ_TEST_OO7=1 GAQ_TEST_MANUAL_SERVICE=1 timeout 120 tools/headless-shell.sh \
        tools/synthetic-oauth-probe.js 'wait-for:global.gaqSyntheticOAuth?.finished' \
        tools/synthetic-oauth-verify.js
}

step "build" tools/build.sh
step "graphical harness isolation" bash tests/graphicalIsolation.test.sh
step "unit tests" timeout 600 gjs -m tests/run.js
step "portable demo" timeout 30 bash tests/portability.sh demo
step "portable package" timeout 30 bash tests/portablePackage.sh
step "desktop installers" timeout 30 bash tests/desktopInstallers.sh
step "OAuth client selection" python3 -I tests/clientImport.test.py
step "portable terminal" timeout 30 bash tests/portability.sh terminal
step "portable D-Bus" timeout 30 bash tests/portability.sh ipc
step "configuration D-Bus" timeout 35 bash tests/portability.sh configuration
step "portable profile migration" timeout 30 bash tests/portability.sh migration
step "portable synthetic timing" timeout 30 bash tests/portability.sh benchmark
step "authored theme variants" python3 -I tools/test-theme-generation.py
step "cross-process disconnect" timeout 90 tests/disconnectDisk.sh
step "private keyring disconnect" timeout 90 tests/disconnectSecrets.sh
step "secret session recovery" timeout 90 bash tests/secretSessionRestart.sh
step "cross-process connector removal" timeout 90 tests/connectorsDisk.sh
step "script syntax" syntax
step "javascript syntax" js_syntax
step "eslint" js_lint
step "extension enables in a shell" shell_loads
step "synthetic OAuth in isolated shell" synthetic_oauth
step "shellcheck" lint
step "schemas" glib-compile-schemas --strict --dry-run schemas
step "translation template" template_in_step
step "translation catalogs" catalogs
step "whitespace" git diff --check HEAD

if [ "${#skipped[@]}" -gt 0 ]; then
    printf 'SKIPPED (not verified here): %s\n' "${skipped[*]}" >&2
    [ "${GAQ_REQUIRE_ALL:-0}" = 1 ] && failed=1
fi
exit "$failed"
