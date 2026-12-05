#!/bin/bash
# Builds and runs the TallyKit tests.
#
# Two things about running Swift with only the Command Line Tools (no full Xcode):
#  1. The screens (TallyScreens) use @State, a macro whose plugin ships only with full Xcode, so they cannot be built here.
#     Nothing else depends on them, so this builds just the test target and what it needs. With full Xcode, plain `swift test` also works.
#  2. SwiftPM sometimes fails to find a macro plugin on a rebuild ("plugin for module '…' not found"). That is a toolchain
#     hiccup, not a test result, so the build is retried (up to 8 times) ONLY when that exact message appears.
#     A real compile error or a failing test is never retried.
cd "$(dirname "$0")" || exit 1
for attempt in 1 2 3 4 5 6 7 8; do
  out=$(swift build --target TallyTests -j 1 2>&1); code=$?
  if echo "$out" | grep -q "plugin for module '.*' not found"; then echo "(toolchain hiccup, retrying build: attempt $attempt)" >&2; continue; fi
  if [ $code -ne 0 ]; then echo "$out"; exit $code; fi
  break
done
[ $code -ne 0 ] && { echo "build failed after 8 attempts (macro plugin not found)" >&2; exit 2; }
swift test --skip-build "$@" 2>&1
