#!/usr/bin/env bash
# Integration test: installs the package into a REAL consumer (via npm pack +
# install, as in real life) and checks two load-bearing properties:
#   1) the config resolves by the PACKAGE NAME (@mikitasazan/config/biome)
#   2) the base formatter spreads through extends (double -> single quotes + ;)
# This is exactly what cannot be checked inside this repo (the fixtures here
# run with root:false).
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)
fail=0

echo "[integration] packing the tarball and installing it into a training consumer..."
TGZ=$(npm pack --silent | tail -1)
# Every temporary directory and every cd into it is fatal BEFORE anything is
# written: a failed mktemp with the cd ignored made this script continue in
# the repo root and overwrite its .gitignore and package.json.
CONS=$(mktemp -d) || { echo "  FAIL: mktemp for the consumer dir failed"; exit 1; }
mv "$TGZ" "$CONS/pkg.tgz"
cd "$CONS" || { echo "  FAIL: cd into the consumer dir failed"; cd "$ROOT"; exit 1; }
git init -q; printf 'node_modules/\n' > .gitignore
echo '{"name":"consumer","version":"1.0.0","private":true}' > package.json
echo '{ "extends": ["@mikitasazan/config/biome"] }' > biome.json
printf 'var greeting = "hello"\nexport const out = greeting\n' > f.ts

if ! npm install -D ./pkg.tgz @biomejs/biome@2.4.15 --silent --no-audit --no-fund >/dev/null 2>&1; then
  echo "  FAIL: the consumer's npm install failed"; cd "$ROOT"; rm -rf "$CONS"; exit 1
fi

echo "[integration] resolve by package name + base lint rule (noVar)"
out=$(./node_modules/.bin/biome check f.ts 2>&1 || true)
if echo "$out" | grep -q noVar; then echo "  OK: '@mikitasazan/config/biome' resolves, noVar fired"; else echo "  FAIL: resolve/lint"; echo "$out"; fail=1; fi

echo "[integration] the base formatter spreads through extends"
fmt=$(./node_modules/.bin/biome format f.ts 2>&1 || true)
if echo "$fmt" | grep -q "'hello';"; then echo "  OK: double quotes -> single quotes + ; (the formatter came from the base)"; else echo "  FAIL: the formatter did not spread"; echo "$fmt"; fail=1; fi

cd "$ROOT"; rm -rf "$CONS"

# 3) bin/init-hooks: writes the hook where git ACTUALLY reads hooks from (core.hooksPath).
# Regression: the bin used to write into .husky/ unconditionally. In a repository with
# core.hooksPath=.githooks (git-guards: master protection + commit-msg) husky overrode
# hooksPath, and those hooks silently stopped working — the linter kept running, so the
# breakage stayed invisible.
echo "[integration] the bin respects core.hooksPath (does not impose husky)"
H=$(mktemp -d) || { echo "  FAIL: mktemp for the hooksPath consumer failed"; exit 1; }
cd "$H" || { echo "  FAIL: cd into the hooksPath consumer failed"; cd "$ROOT"; exit 1; }
git init -q; git config core.hooksPath .githooks; mkdir -p .githooks
printf '#!/bin/sh\nexit 0\n' > .githooks/pre-push; chmod +x .githooks/pre-push
echo '{"name":"h","private":true}' > package.json
# The installer's own exit code is a verdict: a failed run can still leave the
# checked-for file behind, so a mere file check would bless a partial install.
if ! init_err=$(node "$ROOT/bin/init-hooks.mjs" 2>&1 >/dev/null); then
  echo "  FAIL: init-hooks exited non-zero"
  [ -n "$init_err" ] && printf '%s\n' "$init_err" | sed 's/^/    /'
  fail=1
fi
# The guard that was here before the installation must survive it intact: same
# content, still executable — present is not the same as undamaged, and the
# installed hook must be EXECUTABLE or git will not run it. And the files being
# right is not enough: git must still READ .githooks. An installer that moves
# core.hooksPath elsewhere (husky does) leaves every file intact and the hooks
# dead. Compare resolved directories, not spellings: git answers ".githooks/"
# for core.hooksPath=".githooks/", and that is the same working directory.
hooks_dir=$(git rev-parse --git-path hooks)
hooks_dir=${hooks_dir%/}
hooks_resolved=$(realpath "$hooks_dir" 2>/dev/null || printf '%s' "$hooks_dir")
githooks_resolved=$(realpath .githooks 2>/dev/null || printf '%s' ".githooks")
if [ -f .githooks/pre-commit ] && [ -x .githooks/pre-commit ] && [ ! -d .husky ] \
   && [ "$(cat .githooks/pre-push 2>/dev/null)" = "$(printf '#!/bin/sh\nexit 0')" ] \
   && [ -x .githooks/pre-push ] \
   && [ "$hooks_resolved" = "$githooks_resolved" ]; then
  echo "  OK: the hook landed in .githooks, .husky was not created, the pre-push guard is intact"
else
  echo "  FAIL: the bin does not respect core.hooksPath, damaged the pre-push guard, or moved the hook path git reads (got: $hooks_dir)"; fail=1
fi

echo "[integration] the bin without core.hooksPath behaves as before (.husky)"
H2=$(mktemp -d) || { echo "  FAIL: mktemp for the default consumer failed"; exit 1; }
cd "$H2" || { echo "  FAIL: cd into the default consumer failed"; cd "$ROOT"; exit 1; }
git init -q; echo '{"name":"h2","private":true}' > package.json
if ! init_err=$(node "$ROOT/bin/init-hooks.mjs" 2>&1 >/dev/null); then
  echo "  FAIL: init-hooks exited non-zero"
  [ -n "$init_err" ] && printf '%s\n' "$init_err" | sed 's/^/    /'
  fail=1
fi
if [ -f .husky/pre-commit ]; then
  echo "  OK: the default behavior is unchanged"
else
  echo "  FAIL: the default behavior is broken"; fail=1
fi

cd "$ROOT"; rm -rf "$H" "$H2"
if [ "$fail" -ne 0 ]; then echo "INTEGRATION TEST FAILED"; exit 1; fi
echo "INTEGRATION TEST PASSED"
