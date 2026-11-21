#!/bin/bash
# movie-editer の拡張パネルを Premiere Pro（Mac）に入れる。
#   ./scripts/install-mac.sh
# git pull で新しくしたら、もう一度実行して Premiere を起動し直す。
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
dest="$HOME/Library/Application Support/Adobe/CEP/extensions/movie-editer"

mkdir -p "$dest"
rsync -a --delete "$here/extension/" "$dest/"

# 署名していない拡張を読み込めるようにする（Premiere の版ごとに CSXS の番号が違うので、まとめて設定する）
for v in 9 10 11 12 13 14 15; do
  defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1
done

echo "入れました: $dest"
echo "Premiere Pro を起動し直し、ウィンドウ ▸ エクステンション ▸ movie-editer でパネルを開いてください。"
