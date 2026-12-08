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
CONS=$(mktemp -d)
mv "$TGZ" "$CONS/pkg.tgz"
cd "$CONS"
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
H=$(mktemp -d); cd "$H"
git init -q; git config core.hooksPath .githooks; mkdir -p .githooks
printf '#!/bin/sh\nexit 0\n' > .githooks/pre-push; chmod +x .githooks/pre-push
echo '{"name":"h","private":true}' > package.json
node "$ROOT/bin/init-hooks.mjs" >/dev/null 2>&1
if [ -f .githooks/pre-commit ] && [ ! -d .husky ] && [ -f .githooks/pre-push ]; then
  echo "  OK: the hook landed in .githooks, .husky was not created, the pre-push guard is intact"
else
  echo "  FAIL: the bin does not respect core.hooksPath"; fail=1
fi

echo "[integration] the bin without core.hooksPath behaves as before (.husky)"
H2=$(mktemp -d); cd "$H2"
git init -q; echo '{"name":"h2","private":true}' > package.json
node "$ROOT/bin/init-hooks.mjs" >/dev/null 2>&1
if [ -f .husky/pre-commit ]; then
  echo "  OK: the default behavior is unchanged"
else
  echo "  FAIL: the default behavior is broken"; fail=1
fi

cd "$ROOT"; rm -rf "$H" "$H2"
if [ "$fail" -ne 0 ]; then echo "INTEGRATION TEST FAILED"; exit 1; fi
echo "INTEGRATION TEST PASSED"
