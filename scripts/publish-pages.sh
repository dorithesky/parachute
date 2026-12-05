#!/bin/sh
# Build the app and publish it to the gh-pages branch that GitHub Pages serves.
# (This repo is pushed with a GitHub App that cannot create .github/workflows
# files, so Pages runs from a branch instead of an Actions deployment.)
set -e
cd "$(dirname "$0")/.."
( cd app && npm ci --no-audit --no-fund >/dev/null 2>&1 && npm run build >/dev/null )
cp app/dist/index.html app/dist/404.html
WORK="/workspace/.pages-build-$$"
rm -rf "$WORK" || true
mkdir -p "$WORK"
cp -r app/dist/. "$WORK/"
cd "$WORK"
git init -q -b gh-pages
git add -A
git -c user.name="pickle_scout" -c user.email="pickle-scout@users.noreply.github.com" \
  commit -q -m "deploy: Parachute web app ($(date -u +%Y-%m-%dT%H:%MZ))"
git push -q -f https://github.com/dorithesky/parachute.git gh-pages
echo "published to https://dorithesky.github.io/parachute/ ($(git rev-parse --short HEAD))"
