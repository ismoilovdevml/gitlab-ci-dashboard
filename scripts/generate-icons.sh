#!/usr/bin/env bash
# Regenerates the PWA icons and favicon in public/ from the GitLab tanuki in
# public/favicon.svg. Needs ImageMagick 7 (`magick`). Run: npm run icons
#
#   icon-192x192.png, icon-512x512.png   purpose "any": tanuki on transparent
#   icon-maskable-512x512.png            purpose "maskable": full-bleed #1f1e24, tanuki
#                                        inside the 80% safe-zone circle
#   apple-touch-icon.png (180)           opaque #fbfafd (iOS fills transparency with black)
#   favicon.ico                          16, 32 and 48 px
set -euo pipefail

cd "$(dirname "$0")/.."

command -v magick >/dev/null 2>&1 || {
  echo "error: ImageMagick 7 ('magick') is required" >&2
  exit 1
}

SRC=public/favicon.svg
OUT=public
# Bounding box of the tanuki inside the 380x380 viewBox of $SRC (measured with
# `magick -background none raw.svg -format %@ info:` at 10x).
TANUKI_CX=190.05
TANUKI_CY=190.05
TANUKI_W=155.9

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# The source styles paths with CSS classes; inline the fills so any renderer gets them.
sed -e 's/class="cls-1"/fill="#fca326"/' \
    -e 's/class="cls-2"/fill="#fc6d26"/' \
    -e 's/class="cls-3"/fill="#e24329"/' "$SRC" | grep '<path' > "$TMP/paths.svg"
[ "$(wc -l < "$TMP/paths.svg")" -eq 4 ] || {
  echo "error: expected 4 tanuki paths in $SRC" >&2
  exit 1
}

# render SIZE FILL_RATIO BACKGROUND OUTPUT
#   FILL_RATIO: tanuki width as a fraction of the icon width
#   BACKGROUND: a colour, or "none" for transparent
render() {
  local size="$1" ratio="$2" bg="$3" out="$4" scale="4" canvas
  canvas=$((size * scale))
  {
    printf '<svg xmlns="http://www.w3.org/2000/svg" width="%s" height="%s" viewBox="0 0 %s %s">\n' \
      "$canvas" "$canvas" "$size" "$size"
    if [ "$bg" != "none" ]; then
      printf '<rect width="%s" height="%s" fill="%s"/>\n' "$size" "$size" "$bg"
    fi
    awk -v s="$size" -v r="$ratio" -v cx="$TANUKI_CX" -v cy="$TANUKI_CY" -v w="$TANUKI_W" \
      'BEGIN { k = s * r / w; printf "<g transform=\"translate(%f %f) scale(%f) translate(%f %f)\">\n", s / 2, s / 2, k, -cx, -cy }'
    cat "$TMP/paths.svg"
    printf '</g>\n</svg>\n'
  } > "$TMP/icon.svg"
  # Rendered at 4x and downsampled for clean anti-aliasing; metadata stripped so
  # re-running produces byte-identical files.
  magick -background none -density 96 "$TMP/icon.svg" -resize "${size}x${size}" \
    -depth 8 -strip -define png:exclude-chunks=date,time "$out"
}

render 192 0.86 none "$OUT/icon-192x192.png"
render 512 0.86 none "$OUT/icon-512x512.png"
# Safe zone is a centred circle of 40% radius; the tanuki diagonal at 0.55 stays inside it.
render 512 0.55 '#1f1e24' "$OUT/icon-maskable-512x512.png"
render 180 0.66 '#fbfafd' "$OUT/apple-touch-icon.png"

render 16 0.98 none "$TMP/favicon-16.png"
render 32 0.94 none "$TMP/favicon-32.png"
render 48 0.92 none "$TMP/favicon-48.png"
magick "$TMP/favicon-16.png" "$TMP/favicon-32.png" "$TMP/favicon-48.png" "$OUT/favicon.ico"

echo "Icons written to $OUT/"
