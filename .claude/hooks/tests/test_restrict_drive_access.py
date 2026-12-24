"""restrict_drive_access.py のテスト（フックを子プロセスとして起動して確かめる）"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HOOK = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "restrict_drive_access.py")
PREFIX = "mcp__claude_ai_Google_Drive__"
ROOT = "ROOTFOLDER0000000001"
CHILD = "CHILDFILE00000000001"
OUTSIDE = "OUTSIDEFILE000000001"


class RestrictDriveAccessTest(unittest.TestCase):
    def setUp(self):
        self.project = tempfile.mkdtemp()
        os.mkdir(os.path.join(self.project, ".claude"))
        self.config = os.path.join(self.project, ".claude", "drive-access.local.json")
        self.write_config({"allowed_folders": [ROOT], "known_ids": [CHILD]})

    def tearDown(self):
        shutil.rmtree(self.project, ignore_errors=True)

    def write_config(self, data):
        with open(self.config, "w", encoding="utf-8") as f:
            json.dump(data, f)

    def run_hook(self, tool, tool_input, event="PreToolUse", response=None, raw=None):
        payload = {"hook_event_name": event, "tool_name": tool, "tool_input": tool_input, "cwd": self.project}
        if response is not None:
            payload["tool_response"] = response
        env = dict(os.environ, CLAUDE_PROJECT_DIR=self.project)
        result = subprocess.run(
            [sys.executable, "-B", HOOK],
            input=(raw if raw is not None else json.dumps(payload)).encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
        )
        return result.returncode

    def assert_allowed(self, name, tool_input):
        self.assertEqual(self.run_hook(PREFIX + name, tool_input), 0, name)

    def assert_denied(self, name, tool_input):
        self.assertEqual(self.run_hook(PREFIX + name, tool_input), 2, name)

    def test_other_tools_pass(self):
        self.assertEqual(self.run_hook("Bash", {"command": "ls"}), 0)

    def test_create_file(self):
        self.assert_allowed("create_file", {"title": "a", "parentId": ROOT})
        self.assert_allowed("create_file", {"title": "a", "parentId": CHILD})
        self.assert_denied("create_file", {"title": "a", "parentId": OUTSIDE})
        self.assert_denied("create_file", {"title": "a"})
        self.assert_denied("create_file", {"title": "a", "parentId": ["x"]})

    def test_search_files(self):
        self.assert_allowed("search_files", {"query": "'%s' in ancestors" % ROOT})
        self.assert_allowed("search_files", {"query": "parentId = '%s' and title contains 'or not'" % CHILD})
        self.assert_denied("search_files", {"query": "title contains 'x'"})
        self.assert_denied("search_files", {"query": "'%s' in ancestors" % OUTSIDE})
        self.assert_denied("search_files", {"query": "'%s' in ancestors or title contains 'x'" % ROOT})
        self.assert_denied("search_files", {"query": "not '%s' in ancestors" % ROOT})
        self.assert_denied("search_files", {"query": "'%s' in ancestors and '%s' in ancestors" % (ROOT, OUTSIDE)})
        self.assert_denied("search_files", {})

    def test_file_id_tools(self):
        for name in ("get_file_metadata", "read_file_content", "download_file_content", "trash_file", "update_file"):
            self.assert_allowed(name, {"fileId": CHILD})
            self.assert_denied(name, {"fileId": OUTSIDE})
            self.assert_denied(name, {})
        self.assert_allowed("update_file", {"fileId": CHILD, "parentId": ROOT})
        self.assert_denied("update_file", {"fileId": CHILD, "parentId": OUTSIDE})

    def test_always_denied_and_unknown(self):
        for name in ("share_file", "request_access", "list_recent_files", "list_shared_drives", "new_tool"):
            self.assert_denied(name, {"fileId": CHILD})

    def test_missing_or_broken_config_denies(self):
        os.remove(self.config)
        self.assert_denied("create_file", {"title": "a", "parentId": ROOT})
        with open(self.config, "w", encoding="utf-8") as f:
            f.write("{broken")
        self.assert_denied("create_file", {"title": "a", "parentId": ROOT})
        self.write_config({"allowed_folders": []})
        self.assert_denied("create_file", {"title": "a", "parentId": ROOT})

    def test_broken_input_denies(self):
        self.assertEqual(self.run_hook("x", {}, raw="{broken"), 2)

    def test_post_records_ids_of_allowed_calls(self):
        new_id = "NEWFILE0000000000001"
        response = [{"type": "text", "text": json.dumps({"id": new_id, "parentId": "PARENTOFROOT00000001"})}]
        code = self.run_hook(PREFIX + "create_file", {"title": "a", "parentId": ROOT}, "PostToolUse", response)
        self.assertEqual(code, 0)
        with open(self.config, encoding="utf-8") as f:
            data = json.load(f)
        self.assertEqual(data["allowed_folders"], [ROOT])
        self.assertIn(new_id, data["known_ids"])
        self.assertIn(CHILD, data["known_ids"])
        self.assertNotIn("PARENTOFROOT00000001", data["known_ids"])
        self.assert_allowed("update_file", {"fileId": new_id, "title": "b"})

    def known_ids_after(self, response, tool="search_files"):
        """結果を受け取った後の known_ids を返す"""
        self.write_config({"allowed_folders": [ROOT], "known_ids": [CHILD]})
        tool_input = {"query": "'%s' in ancestors" % ROOT} if tool == "search_files" else {"fileId": CHILD}
        self.assertEqual(self.run_hook(PREFIX + tool, tool_input, "PostToolUse", response), 0)
        with open(self.config, encoding="utf-8") as f:
            return json.load(f)["known_ids"]

    def test_post_records_search_results_in_every_response_form(self):
        first, second = "NEWFILE0000000000003", "NEWFILE0000000000004"
        body = {"files": [{"id": first, "title": "a"}, {"id": second, "title": "b"}], "nextPageToken": "x"}
        text = json.dumps(body)
        blocks = [{"type": "text", "text": text}]
        for response in (body, text, blocks, {"content": blocks}, {"structuredContent": body}):
            self.assertEqual(sorted(self.known_ids_after(response)), sorted([CHILD, first, second]), response)

    def test_post_ignores_ids_written_in_values(self):
        new_id = "NEWFILE0000000000005"
        titles = (
            '"id":"%s"' % OUTSIDE,
            '{"id": "%s"}' % OUTSIDE,
            '{"files": [{"id": "%s"}]}' % OUTSIDE,
            json.dumps([{"type": "text", "text": json.dumps({"id": OUTSIDE})}]),
        )
        for title in titles:
            file = {"id": new_id, "title": title, "description": title}
            for body, tool in (({"files": [file]}, "search_files"), (file, "get_file_metadata")):
                text = json.dumps(body)
                for response in (body, text, [{"type": "text", "text": text}]):
                    self.assertEqual(sorted(self.known_ids_after(response, tool)), sorted([CHILD, new_id]), response)
        self.assert_denied("read_file_content", {"fileId": OUTSIDE})

    def test_post_ignores_ids_of_other_objects(self):
        body = {"id": "NEWFILE0000000000006", "owner": {"id": OUTSIDE}, "properties": {"id": OUTSIDE}}
        self.assertNotIn(OUTSIDE, self.known_ids_after(body, "get_file_metadata"))

    def test_post_ignores_unreadable_responses(self):
        for response in ('"id":"%s"' % OUTSIDE, "error", [], {}, [1, None], {"files": "x"}, {"id": 1}, {"id": "short"}):
            self.assertEqual(self.known_ids_after(response), [CHILD], response)

    def test_post_does_not_record_denied_calls(self):
        new_id = "NEWFILE0000000000002"
        response = json.dumps({"id": new_id})
        self.run_hook(PREFIX + "create_file", {"title": "a", "parentId": OUTSIDE}, "PostToolUse", response)
        self.run_hook(PREFIX + "get_file_permissions", {"fileId": CHILD}, "PostToolUse", response)
        with open(self.config, encoding="utf-8") as f:
            self.assertNotIn(new_id, json.load(f)["known_ids"])


if __name__ == "__main__":
    unittest.main()
