#!/bin/sh
# Makes portable/AppIcon.ico (the Windows installer's, shortcuts' and uninstaller's icon) from portable/icon.svg. Run it
# after a change to icon.svg, on a Mac with ImageMagick (magick). Windows only: no .icns (D-041). QuickLook draws the SVG
# (gradients, clips, shadows) but only on white, so it draws it twice, on white and on black, and the transparency is
# recovered from the difference between the two (as PSD Desk's portable/make-icon.sh).
set -eu
cd "$(dirname "$0")"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

mkdir "$tmp/w" "$tmp/b"
cp icon.svg "$tmp/w/icon.svg"
awk 'NR==1 { print; print "<rect width=\"1024\" height=\"1024\" fill=\"#000\"/>"; next } { print }' icon.svg >"$tmp/b/icon.svg"
qlmanage -t -s 1024 -o "$tmp/w" "$tmp/w/icon.svg" >/dev/null 2>&1
qlmanage -t -s 1024 -o "$tmp/b" "$tmp/b/icon.svg" >/dev/null 2>&1
for f in "$tmp/w/icon.svg.png" "$tmp/b/icon.svg.png"; do
  [ -s "$f" ] || { echo "make-icon: QuickLook did not draw $f" >&2; exit 1; }
done

# alpha = 1 - (white - black); colour = black / alpha
magick "$tmp/w/icon.svg.png" "$tmp/b/icon.svg.png" -compose difference -composite -channel G -separate +channel -negate "$tmp/alpha.png"
magick "$tmp/b/icon.svg.png" "$tmp/w/icon.svg.png" -fx "a=1-(v.g-u.g); a<=0.002 ? 0 : u/a" "$tmp/rgb.png"
magick "$tmp/rgb.png" "$tmp/alpha.png" -alpha off -compose CopyOpacity -composite "PNG32:$tmp/icon.png"

magick "$tmp/icon.png" -define icon:auto-resize=256,128,64,48,32,24,16 AppIcon.ico
echo "$(pwd)/AppIcon.ico"
