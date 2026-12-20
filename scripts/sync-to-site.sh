#!/bin/sh
# Copy Gin Duel into the asherpfeifer.com site repo:
#   static game  -> <site>/public/gin-duel/
#   API + store  -> <site>/src/gin-duel.js  (imports point at the static copy of the engine)
# Usage: scripts/sync-to-site.sh [path-to-site-repo]   (default: ../asherpfeifer)
set -eu
HERE=$(cd "$(dirname "$0")/.." && pwd)
SITE=$(cd "${1:-$HERE/../asherpfeifer}" && pwd)
[ -f "$SITE/wrangler.jsonc" ] || { echo "No wrangler.jsonc in $SITE" >&2; exit 1; }

DEST="$SITE/public/gin-duel"
rm -rf "$DEST"
mkdir -p "$DEST/js/screens"
cp "$HERE/index.html" "$HERE/style.css" "$HERE/icon.svg" "$HERE/apple-touch-icon.png" "$HERE/manifest.webmanifest" "$DEST/"
cp "$HERE"/js/*.js "$DEST/js/"
cp "$HERE"/js/screens/*.js "$DEST/js/screens/"

sed "s#'\.\./js/#'../public/gin-duel/js/#g" "$HERE/server/gin.js" > "$SITE/src/gin-duel.js"
echo "Synced Gin Duel into $SITE"
