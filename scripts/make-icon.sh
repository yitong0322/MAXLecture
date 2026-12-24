#!/bin/sh
# Rebuilds desktop/resources/icon.icns, every size of it, from desktop/resources/icon.png.
# icon.png is the finished 1024 x 1024 picture as the designer delivered it, tile and shadow included;
# icon.svg is the drawing it came from. Needs only the macOS tools sips and iconutil.
set -eu
cd "$(dirname "$0")/../desktop/resources"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir "$work/icon.iconset"
for size in 16 32 128 256 512; do
  for scale in 1 2; do
    pixels=$((size * scale))
    name="icon_${size}x${size}$([ "$scale" = 2 ] && echo @2x || true).png"
    if [ "$pixels" = 1024 ]; then
      cp icon.png "$work/icon.iconset/$name" # as delivered
    else
      sips -z "$pixels" "$pixels" icon.png --out "$work/icon.iconset/$name" >/dev/null
    fi
  done
done
iconutil -c icns "$work/icon.iconset" -o icon.icns
echo "wrote $(pwd)/icon.icns"
