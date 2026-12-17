#!/bin/sh
# Bumps the build number shown in the game and appended to every script URL (?v=N),
# so browsers fetch fresh files after each deploy instead of cached ones.
# Run from the repo root before committing a change: sh tools/bump-build.sh
set -e
cur=$(sed -n 's/^export const BUILD = \([0-9]*\);.*/\1/p' src/build.js)
next=$((cur + 1))
sed -i "s/^export const BUILD = [0-9]*;/export const BUILD = $next;/" src/build.js
sed -i -E "s#(\.js)(\?v=[0-9]+)?\"#\1?v=$next\"#g" index.html src/*.js
sed -i -E "s#(style\.css)(\?v=[0-9]+)?\"#\1?v=$next\"#" index.html
echo "Build $next"
