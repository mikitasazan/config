#!/usr/bin/env bash
# Smoke test: every config loads, the rule under test fires,
# and the base does NOT leak React rules (the separation guard).
set -uo pipefail
cd "$(dirname "$0")/.."

BIOME=./node_modules/.bin/biome
ESLINT=./node_modules/.bin/eslint
TSC=./node_modules/.bin/tsc
fail=0

contains() { # desc, substr, output
  if echo "$3" | grep -q "$2"; then echo "  OK: $1"; else echo "  FAIL: $1 (expected '$2')"; fail=1; fi
}
absent() { # desc, substr, output, exit_code
  # The command must have actually run: a crashed run (non-zero exit) whose
  # error text merely lacks the substring is not "absent" — it is unverified.
  if [ "$4" -ne 0 ]; then echo "  FAIL: $1 (the check command exited $4)"; fail=1; return; fi
  if echo "$3" | grep -q "$2"; then echo "  FAIL: $1 ('$2' must be absent)"; fail=1; else echo "  OK: $1"; fi
}
clean() { # desc, exit
  if [ "$2" -eq 0 ]; then echo "  OK: $1"; else echo "  FAIL: $1 (exit=$2)"; fail=1; fi
}

echo "[biome base] bad.ts catches noVar"
out=$($BIOME check test/fixtures/biome-base/bad.ts 2>&1); contains "noVar fires" "noVar" "$out"

echo "[biome base] good.ts is clean"
$BIOME check test/fixtures/biome-base/good.ts >/dev/null 2>&1; clean "good.ts clean" $?

echo "[split guard] the base ALONE includes no React rules"
out=$($BIOME check test/fixtures/biome-base-only/frag.tsx 2>&1); absent "base lacks useFragmentSyntax" "useFragmentSyntax" "$out" $?

echo "[biome react] base+react catches useFragmentSyntax"
out=$($BIOME check test/fixtures/biome-react/Comp.tsx 2>&1); contains "react preset adds rule" "useFragmentSyntax" "$out"

echo "[biome astro] base+astro stays silent on a .astro import"
$BIOME check test/fixtures/biome-astro/Page.astro >/dev/null 2>&1; clean "astro override silences unused import" $?

echo "[eslint base] bad.js catches padding-line"
out=$($ESLINT -c test/fixtures/eslint/eslint.config.mjs test/fixtures/eslint/bad.js 2>&1); contains "padding rule fires" "padding-line-between-statements" "$out"

echo "[tsconfig] the strict base catches implicit any"
out=$($TSC -p test/fixtures/tsconfig/tsconfig.json 2>&1); contains "strict catches implicit any" "TS7006" "$out"

echo "[tsconfig node] the preset inherits strict + NodeNext resolution"
out=$($TSC -p test/fixtures/tsconfig-node/tsconfig.json 2>&1); contains "node preset inherits strict" "TS7006" "$out"
cfg=$($TSC -p test/fixtures/tsconfig-node/tsconfig.json --showConfig 2>&1); contains "node preset uses nodenext" "nodenext" "$cfg"

echo "[tsconfig bundler] the preset inherits strict + Bundler resolution"
out=$($TSC -p test/fixtures/tsconfig-bundler/tsconfig.json 2>&1); contains "bundler preset inherits strict" "TS7006" "$out"
cfg=$($TSC -p test/fixtures/tsconfig-bundler/tsconfig.json --showConfig 2>&1); contains "bundler preset uses bundler" "bundler" "$cfg"

if [ "$fail" -ne 0 ]; then echo "SMOKE TEST FAILED"; exit 1; fi
echo "SMOKE TEST PASSED"
