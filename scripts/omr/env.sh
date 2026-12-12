# 変換用の道具（Audiveris）の置き場所と，動かすための環境変数．setup.sh と convert.sh から読み込む．
# 道具はリポジトリ直下の .tools/（git の対象外）に置く．コンテナを作り直しても残る．

OMR_REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AUDIVERIS_VERSION="5.11.0"
AUDIVERIS_HOME="$OMR_REPO_ROOT/.tools/audiveris"
AUDIVERIS_BIN="$AUDIVERIS_HOME/app/opt/audiveris/bin/Audiveris"

# 設定・キャッシュをホームディレクトリではなく .tools/ の中に作らせる
export XDG_CONFIG_HOME="$AUDIVERIS_HOME/home/config"
export XDG_DATA_HOME="$AUDIVERIS_HOME/home/data"
export XDG_CACHE_HOME="$AUDIVERIS_HOME/home/cache"
# 同梱の Java が libgtk-3.so（版番号なしの名前）を探すため，リンクを置いた場所を教える
export LD_LIBRARY_PATH="$AUDIVERIS_HOME/libs${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
# 画面の無い環境で動かす
export JAVA_TOOL_OPTIONS="-Djava.awt.headless=true"
