#!/bin/sh
# Gate: test names ratchet (head only). Usage: gates/test-names.sh
# Lists the jest test names of the head (in place) and of the base (read from git at the base commit, no checkout), then
# fails when a base name is gone and the ticket does not name it (lost-test), or when the ticket names a name that is
# not lost (named-not-removed). Names are read from the test sources by tools/testNames.ts; no test is run.
# Env from the engine: HARNESS_GATE_BASE, HARNESS_GATE_HEAD (full lowercase sha), HARNESS_GATE_REMOVED_TESTS
# (newline joined ids, may be empty but must be set). A bad env value, a missing node_modules (typescript, tsx),
# a failed list or a failed compare step fails closed.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR
fail() {
    echo "test-names: $*" >&2
    exit 1
}
sha_ok() {
    case $1 in
        *[!0123456789abcdef]*) return 1 ;;
    esac
    [ "${#1}" -eq 40 ]
}
sha_ok "${HARNESS_GATE_BASE-}" || fail "HARNESS_GATE_BASE is unset or not a full lowercase sha"
sha_ok "${HARNESS_GATE_HEAD-}" || fail "HARNESS_GATE_HEAD is unset or not a full lowercase sha"
[ -n "${HARNESS_GATE_REMOVED_TESTS+x}" ] || fail "HARNESS_GATE_REMOVED_TESTS is unset"
base=$HARNESS_GATE_BASE
head=$HARNESS_GATE_HEAD
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd) || fail "cannot find the repo folder"
git -C "$root" cat-file -e "$base^{commit}" 2>/dev/null || fail "the base is not a commit of this clone"
[ "$(git -C "$root" rev-parse HEAD 2>/dev/null)" = "$head" ] || fail "HARNESS_GATE_HEAD is not the folder HEAD"

# A fresh clone has no node_modules: link it from the clone origin's folder, as gates/node-checks.sh does.
# This gate does not install.
cd "$root" || fail "cannot enter the repo folder"
if [ ! -e node_modules ]; then
    origin=$(git remote get-url origin 2>/dev/null || true)
    case "$origin" in
        /*) if [ -d "$origin/node_modules" ]; then ln -s "$origin/node_modules" node_modules; fi ;;
    esac
fi
if [ ! -d node_modules ] || [ ! -d node_modules/typescript ] || [ ! -f node_modules/tsx/dist/cli.mjs ]; then
    fail "node_modules (with typescript and tsx) is missing; this gate does not install"
fi

node node_modules/tsx/dist/cli.mjs tools/testNames.ts check --base "$base"
