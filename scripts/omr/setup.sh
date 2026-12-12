#!/usr/bin/env bash
# 楽譜の変換に使う道具を入れる（何度実行してもよい．入っていれば何もしない）．
#   - Audiveris（PDF の楽譜を読み取る）: 配布パッケージを .tools/audiveris/ に展開する（システムには入れない）
#   - Audiveris が必要とするライブラリと，PDF を画像にする pdftoppm: apt で入れる（コンテナを作り直すと消えるので，その都度入る）
# 実行: bash scripts/omr/setup.sh
set -euo pipefail
# shellcheck source=scripts/omr/env.sh
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

APT_PACKAGES=(poppler-utils libgtk-3-0t64 libxtst6 libxi6 libxrender1 libxext6 unzip)
missing=()
for package in "${APT_PACKAGES[@]}"; do
  dpkg -s "$package" >/dev/null 2>&1 || missing+=("$package")
done
if ((${#missing[@]} > 0)); then
  echo "apt で入れる: ${missing[*]}"
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "${missing[@]}"
fi

if [[ ! -x "$AUDIVERIS_BIN" ]]; then
  deb="Audiveris-${AUDIVERIS_VERSION}-ubuntu24.04-x86_64.deb"
  url="https://github.com/Audiveris/audiveris/releases/download/${AUDIVERIS_VERSION}/${deb}"
  echo "Audiveris ${AUDIVERIS_VERSION} を取得する"
  mkdir -p "$AUDIVERIS_HOME/download" "$AUDIVERIS_HOME/app"
  curl -fsSL -o "$AUDIVERIS_HOME/download/$deb" "$url"
  dpkg-deb -x "$AUDIVERIS_HOME/download/$deb" "$AUDIVERIS_HOME/app"
  rm -rf "$AUDIVERIS_HOME/download"
fi

mkdir -p "$AUDIVERIS_HOME/libs"
ln -sf /lib/x86_64-linux-gnu/libgtk-3.so.0 "$AUDIVERIS_HOME/libs/libgtk-3.so"

echo "準備完了: $AUDIVERIS_BIN"
