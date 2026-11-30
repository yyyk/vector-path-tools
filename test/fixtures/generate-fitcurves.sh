#!/bin/sh
# Generates fitcurves.json: Graphics Gems' FitCurve (Philip J. Schneider,
# gems/FitCurves.c) on deterministic inputs (see fitcurves-gen/main.c), the
# reference the port in src/graphics-gems/fit-curves.ts must match bit for bit
# with its crossed-handles check off. FitCurves.c is compiled without its
# TESTMODE demo, as K&R C, and with -ffp-contract=off, so that no multiply and
# add are fused, as in JavaScript. Without a path, clones the GraphicsGems
# repository at commit bcb67a6c302325500d28a4d162927d62cd04997b into
# test/fixtures/.cache/graphics-gems.
#   sh test/fixtures/generate-fitcurves.sh [/path/to/GraphicsGems] > test/fixtures/fitcurves.json
set -e
here=$(cd "$(dirname "$0")" && pwd)
if [ -n "$1" ]; then
  gg=$(cd "$1" && pwd)
else
  . "$here/checkout.sh"
  gg=$(checkout graphics-gems https://github.com/erich666/GraphicsGems.git bcb67a6c302325500d28a4d162927d62cd04997b)
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
grep -v '^#define TESTMODE' "$gg/gems/FitCurves.c" > "$work/FitCurves.c"
cp "$gg/gems/GraphicsGems.h" "$work/"
flags="-O2 -ffp-contract=off -w -I$work"
clang -std=gnu89 $flags -c "$work/FitCurves.c" -o "$work/FitCurves.o"
clang -std=gnu89 $flags -c "$gg/GraphicsGems.c" -o "$work/GraphicsGems.o"
clang -std=c11 $flags -c "$here/fitcurves-gen/main.c" -o "$work/main.o"
clang "$work/FitCurves.o" "$work/GraphicsGems.o" "$work/main.o" -lm -o "$work/gen"
"$work/gen"
