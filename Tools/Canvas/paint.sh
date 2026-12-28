#!/usr/bin/env bash
# Paints every plan and puts the strokes and previews into the app.
# bash Tools/Canvas/paint.sh [plan name ...]
set -euo pipefail
cd "$(dirname "$0")"
app="../../Gallery Glow"
cargo build --release --manifest-path painter/Cargo.toml
painter="${CARGO_TARGET_DIR:-painter/target}/release/painter"
mkdir -p "$app/Canvases"
"$painter" brush "$app/Canvases/Canvas_Brush.bin"
[ $# -gt 0 ] || set -- $(cd plans; for plan in *.json; do echo "${plan%.json}"; done)
for plan in "$@"; do
  image="$(sed -n 's/^ *"image": "\(.*\)",*$/\1/p' "plans/$plan.json")"
  film="$app/Canvases/Canvas_$image.bin"
  "$painter" paint "plans/$plan.json" "$app/Artworks" "$app/Canvases/Canvas_Brush.bin" "$film" recipes.json
  "$painter" card "$film" "$app/Artworks/$image.jpg" "$app/Canvases/Canvas_Brush.bin" "$app/Canvases/Canvas_$image.jpg"
done
