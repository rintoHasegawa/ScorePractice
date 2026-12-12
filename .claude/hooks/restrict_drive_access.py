"""Google ドライブのコネクタを，指定したフォルダの配下だけに制限するフック.

PreToolUse と PostToolUse の両方から呼ばれる（フック入力の hook_event_name で分ける）．

- PreToolUse: ドライブのツール呼び出しを検査し，許可したフォルダの配下以外を対象に
  したものを拒否する（exit 2）．
- PostToolUse: 許可された呼び出しの結果に出てきたファイル・フォルダの ID を覚える．
  ドライブの ID からは親フォルダが分からないので，「許可したフォルダの配下だと
  確かめられた ID」を覚えておき，次回以降の検査に使う．

設定ファイル: <リポジトリ>/.claude/drive-access.local.json（git の対象外）
    {"allowed_folders": ["<フォルダの ID>"], "known_ids": ["<配下の ID>", ...]}
  allowed_folders: 触ってよいフォルダの ID（人が書く）．
  known_ids: 配下だと確かめられた ID（このフックが書き足す）．
  ファイルが無い・壊れている・allowed_folders が空のときは，ドライブのツールを
  すべて拒否する．

判定（「範囲内」= allowed_folders か known_ids にある ID）:
- 常に拒否: 共有（share_file），アクセスの依頼（request_access），絞り込めない一覧
  （list_recent_files・list_shared_drives・get_shared_drive_metadata），知らないツール
- create_file: parentId が範囲内
- search_files: 問い合わせが「'<ID>' in ancestors」か「parentId = '<ID>'」で範囲内に
  絞られていて，or・not を含まない（絞り込みを外せるため）
- それ以外（fileId を取るツール）: fileId が範囲内．parentId があればそれも範囲内
- 入力が壊れている・想定外の例外: 拒否する

Python 3.7 以上で動く書き方にする．
"""

import json
import os
import re
import sys

TOOL_PATTERN = re.compile(r"^mcp__.*Google_Drive__(.+)$")

ALWAYS_DENIED = {
    "share_file",
    "request_access",
    "list_recent_files",
    "list_shared_drives",
    "get_shared_drive_metadata",
}
FILE_ID_TOOLS = {
    "get_file_metadata",
    "get_file_permissions",
    "read_file_content",
    "download_file_content",
    "list_file_revisions",
    "update_file",
    "copy_file",
    "trash_file",
}
# 結果に出てきた ID を覚えるツール（結果が範囲内のファイル・フォルダだけになるもの）
RECORDING_TOOLS = {"create_file", "search_files", "get_file_metadata", "update_file", "copy_file"}

ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{10,}$")
# 結果の文字列から "id":"..." を拾う（入れ子で引用符がエスケープされていても拾う）
RESPONSE_ID_PATTERN = re.compile(r'\\*"id\\*"\s*:\s*\\*"([A-Za-z0-9_-]{10,})\\*"')
ANCESTORS_PATTERN = re.compile(r"'([^']*)'\s+in\s+ancestors", re.IGNORECASE)
PARENT_PATTERN = re.compile(r"parentId\s*=\s*'([^']*)'", re.IGNORECASE)
QUOTED_PATTERN = re.compile(r"'(?:\\.|[^'\\])*'")
WIDENING_PATTERN = re.compile(r"\b(or|not)\b", re.IGNORECASE)

CONFIG_NAME = "drive-access.local.json"


def config_path(hook_input):
    root = os.environ.get("CLAUDE_PROJECT_DIR") or hook_input.get("cwd") or os.getcwd()
    return os.path.join(root, ".claude", CONFIG_NAME)


def load_config(path):
    """設定を読む．読めなければ (空, 空) を返す（= すべて拒否になる）"""
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return [], []
    if not isinstance(data, dict):
        return [], []

    def ids_of(key):
        value = data.get(key)
        if not isinstance(value, list):
            return []
        return [v for v in value if isinstance(v, str) and ID_PATTERN.match(v)]

    return ids_of("allowed_folders"), ids_of("known_ids")


def check(tool, tool_input, in_scope):
    """拒否する理由を返す．許可するときは None"""
    if tool in ALWAYS_DENIED:
        return "このツールは，フォルダで絞り込めないため使えません"

    if tool == "create_file":
        parent = tool_input.get("parentId")
        if not isinstance(parent, str) or parent not in in_scope:
            return "parentId が許可したフォルダの配下ではありません"
        return None

    if tool == "search_files":
        query = tool_input.get("query")
        if not isinstance(query, str):
            return "問い合わせ（query）がありません"
        folder_ids = ANCESTORS_PATTERN.findall(query) + PARENT_PATTERN.findall(query)
        if not folder_ids:
            return "問い合わせを「'<フォルダの ID>' in ancestors」で絞ってください"
        if any(folder_id not in in_scope for folder_id in folder_ids):
            return "問い合わせのフォルダが許可したフォルダの配下ではありません"
        if WIDENING_PATTERN.search(QUOTED_PATTERN.sub("''", query)):
            return "問い合わせに or・not は使えません（絞り込みが外れるため）"
        return None

    if tool in FILE_ID_TOOLS:
        file_id = tool_input.get("fileId")
        if not isinstance(file_id, str) or file_id not in in_scope:
            return "fileId が許可したフォルダの配下だと確かめられていません"
        if "parentId" in tool_input:
            parent = tool_input.get("parentId")
            if not isinstance(parent, str) or parent not in in_scope:
                return "移動先（parentId）が許可したフォルダの配下ではありません"
        return None

    return "知らないツールです（フックに判定を足してください）"


def record(path, tool_response, allowed, known):
    """結果に出てきた ID を known_ids に書き足す"""
    text = json.dumps(tool_response, ensure_ascii=False)
    found = [i for i in RESPONSE_ID_PATTERN.findall(text) if i not in allowed and i not in known]
    if not found:
        return
    merged = known + sorted(set(found))
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"allowed_folders": allowed, "known_ids": merged}, f, ensure_ascii=False, indent=2)
        f.write("\n")


def main():
    hook_input = json.load(sys.stdin)
    if not isinstance(hook_input, dict):
        raise ValueError("フック入力が壊れています")
    match = TOOL_PATTERN.match(str(hook_input.get("tool_name", "")))
    if match is None:
        return 0
    tool = match.group(1)
    tool_input = hook_input.get("tool_input")
    if not isinstance(tool_input, dict):
        tool_input = {}

    path = config_path(hook_input)
    allowed, known = load_config(path)
    in_scope = set(allowed) | set(known)
    is_post = hook_input.get("hook_event_name") == "PostToolUse"

    if not allowed:
        if is_post:
            return 0
        sys.stderr.write(
            "Google ドライブの操作をブロックしました: .claude/%s に allowed_folders がありません\n" % CONFIG_NAME
        )
        return 2

    reason = check(tool, tool_input, in_scope)
    if is_post:
        # 検査を通った呼び出しの結果だけを覚える
        if reason is None and tool in RECORDING_TOOLS:
            record(path, hook_input.get("tool_response"), allowed, known)
        return 0
    if reason is not None:
        sys.stderr.write("Google ドライブの操作をブロックしました（%s）: %s\n" % (tool, reason))
        return 2
    return 0


if __name__ == "__main__":
    try:
        code = main()
    except Exception as error:  # 想定外の例外は拒否する
        sys.stderr.write("Google ドライブのフックで想定外のエラーが起きたためブロックしました: %r\n" % (error,))
        code = 2
    sys.exit(code)
