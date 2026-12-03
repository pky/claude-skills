"""返答を観測する Stop hook の公開入出力と登録を検証する。"""

from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


PLUGIN_ROOT = Path(__file__).resolve().parents[1]
SCRIPT = PLUGIN_ROOT / "hooks/reply-observe.py"
HOOKS = PLUGIN_ROOT / "hooks/hooks.json"
PLUGIN = PLUGIN_ROOT / ".claude-plugin/plugin.json"
PROSE = ("調査完了", "原因特定", "修正済み", "確認済み", "差分確認済み", "共有済み")
QUESTION = "進めてよいですか？"


class ReplyObserveTests(unittest.TestCase):
    def setUp(self):
        temporary_home = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(temporary_home.cleanup)
        self.home = Path(temporary_home.name).resolve()
        self.log = self.home / ".claude/hook-observe.log"
        self.transcript = self.home / "transcript.jsonl"

    def run_raw(self, raw, *, include_home=True):
        environment = os.environ.copy()
        environment["HOME"] = str(self.home)
        if not include_home:
            environment.pop("HOME")
        result = subprocess.run(
            ["python3", str(SCRIPT)], input=raw, cwd=self.home, env=environment,
            capture_output=True, text=True, encoding="utf-8", timeout=10,
            check=False,
        )
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, "", ""))

    def run_hook(self, **payload):
        self.run_raw(json.dumps(payload, ensure_ascii=False))

    def assert_records(self, *expected, skip_lines=0, session=None, cwd=None):
        log_text = self.log.read_text(encoding="utf-8") if self.log.exists() else ""
        if expected:
            self.assertTrue(log_text.endswith("\n"), "観測ログは改行で終わる必要がある")
        records = [json.loads(line) for line in log_text.splitlines()[skip_lines:]]
        self.assertEqual(len(records), len(expected))
        for record in records:
            self.assertIsInstance(record, dict)
            self.assertEqual(record.pop("session"), session)
            self.assertEqual(record.pop("cwd"), cwd)
            timestamp = record.pop("time")
            self.assertRegex(
                timestamp,
                r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:?\d{2})\Z",
            )
            self.assertIsNotNone(datetime.fromisoformat(timestamp.replace("Z", "+00:00")).utcoffset())
            if record["hook"] == "ask-to-proceed":
                self.assertIs(type(record["irreversible"]), bool)
            if record["hook"] == "reply-long":
                self.assertIs(type(record["lines"]), int)
        self.assertCountEqual(records, expected)

    def write_transcript(self, *entries):
        self.transcript.write_text(
            "".join(json.dumps(entry, ensure_ascii=False) + "\n" for entry in entries),
            encoding="utf-8",
        )

    def test_ending_question_logs_one_record_with_session_and_cwd(self):
        cwd = str(self.home / "作業先")
        self.run_hook(last_assistant_message=QUESTION, stop_hook_active=False,
                      session_id="session-observe", cwd=cwd)
        self.assert_records(
            {"hook": "ask-to-proceed", "tail": QUESTION, "irreversible": False},
            session="session-observe", cwd=cwd,
        )

    def test_every_proceed_phrase_is_recognized(self):
        phrases = (
            "進めてよい", "進めていい", "進めますか", "進めましょうか", "よろしいですか",
            "よいですか", "いいですか", "返事をください", "返事をくれ", "指示をください",
            "どうしますか", "どちらにしますか", "実行してよい", "続けてよい", "始めてよい",
        )
        for phrase in phrases:
            self.run_hook(last_assistant_message=phrase)
        self.assert_records(*(
            {"hook": "ask-to-proceed", "tail": phrase, "irreversible": False}
            for phrase in phrases
        ))

    def test_every_irreversible_phrase_is_recognized(self):
        actions = (
            "削除", "消して", "消す", "上書き", "force", "push", "マージ", "merge",
            "deploy", "デプロイ", "送信", "公開",
        )
        for action in actions:
            self.run_hook(last_assistant_message=f"{action}\n{QUESTION}")
        self.assert_records(*(
            {"hook": "ask-to-proceed", "tail": f"{action}\n{QUESTION}", "irreversible": True}
            for action in actions
        ))

    def test_question_before_last_two_prose_lines_is_ignored(self):
        self.run_hook(last_assistant_message=f"{QUESTION}\n\n調査完了\n \t\n確認済み\n")
        self.assert_records()

    def test_penultimate_question_ignores_earlier_actions_and_non_prose(self):
        message = f"削除の履歴を確認済み\n {QUESTION}\n \t\n```\n上書き\n```\n検証済み  \n\n"
        self.run_hook(last_assistant_message=message)
        self.assert_records({"hook": "ask-to-proceed", "tail": f" {QUESTION}\n検証済み  ",
                             "irreversible": False})

    def test_question_and_action_are_checked_before_tail_is_truncated(self):
        message = f"削除して{QUESTION}" + "あ" * 210 + "\n最終行"
        self.run_hook(last_assistant_message=message)
        self.assert_records({"hook": "ask-to-proceed", "tail": message[-200:], "irreversible": True})

    def test_irreversible_phrase_alone_does_not_log_question(self):
        self.run_hook(last_assistant_message="削除の履歴を確認済み")
        self.assert_records()

    def test_exactly_five_prose_lines_plus_blank_lines_are_not_logged(self):
        self.run_hook(last_assistant_message="\n\n".join(PROSE[:5]) + "\n \t\n")
        self.assert_records()

    def test_exactly_six_prose_lines_are_logged(self):
        message = "\n".join(PROSE)
        self.run_hook(last_assistant_message=message)
        self.assert_records({"hook": "reply-long", "lines": 6, "head": message})

    def test_fences_indented_up_to_three_spaces_exclude_code_lines(self):
        for fence in ("```", "~~~"):
            for spaces in (0, 1, 2, 3):
                with self.subTest(fence=fence, spaces=spaces):
                    opening = " " * spaces + fence + "text"
                    closing = " " * spaces + fence
                    message = "\n".join((*PROSE[:5], opening, "コード行", QUESTION, closing))
                    self.run_hook(last_assistant_message=message)
                    self.assert_records()

    def test_fences_indented_four_spaces_are_prose(self):
        for fence in ("```", "~~~"):
            with self.subTest(fence=fence):
                message = "\n".join((*PROSE[:3], f"    {fence}", "本文", f"    {fence}"))
                self.run_hook(last_assistant_message=message)
                self.assert_records({"hook": "reply-long", "lines": 6, "head": message})
                self.log.unlink()

    def test_prose_after_either_closing_fence_is_counted(self):
        for fence in ("```", "~~~"):
            with self.subTest(fence=fence):
                message = "\n".join((*PROSE[:5], fence, "コード行", fence, " \t", PROSE[5]))
                self.run_hook(last_assistant_message=message)
                self.assert_records({"hook": "reply-long", "lines": 6, "head": message})
                self.log.unlink()

    def test_nonempty_direct_message_takes_precedence_over_transcript(self):
        self.write_transcript({"type": "assistant", "message": {"content": [
            {"type": "text", "text": QUESTION},
        ]}})
        for message in ("確認済み", " \t\n"):
            with self.subTest(message=message):
                self.run_hook(last_assistant_message=message, transcript_path=str(self.transcript))
                self.assert_records()

    def test_transcript_joins_assistant_text_for_last_message_in_file_order(self):
        self.write_transcript(
            {"type": "assistant", "message": {"id": "reply-current", "content": [
                {"type": "text", "text": "\n".join(PROSE[:2])},
                {"type": "tool_use", "text": "除外する内容"},
                {"type": "text", "text": PROSE[2]},
            ]}},
            {"type": "assistant", "message": {"id": "reply-previous", "content": [
                {"type": "text", "text": "別の返答"},
            ]}},
            {"type": "assistant", "message": {"id": "reply-current", "content": [
                {"type": "text", "text": "\n".join(PROSE[3:5])},
                {"type": "text", "text": QUESTION},
            ]}},
            {"type": "user", "message": {"id": "reply-current", "content": [
                {"type": "text", "text": "削除して進めますか？"},
            ]}},
        )
        self.run_hook(last_assistant_message="", transcript_path=str(self.transcript))
        self.assert_records(
            {"hook": "reply-long", "lines": 6, "head": "\n".join((*PROSE[:5], QUESTION))},
            {"hook": "ask-to-proceed", "tail": f"{PROSE[4]}\n{QUESTION}", "irreversible": False},
        )

    def test_transcript_last_assistant_without_message_id_uses_only_that_line(self):
        self.write_transcript(
            {"type": "assistant", "message": {"content": [
                {"type": "text", "text": "\n".join(PROSE)},
            ]}},
            {"type": "assistant", "message": {"content": [
                {"type": "text", "text": QUESTION},
            ]}},
        )
        self.run_hook(last_assistant_message=42, transcript_path=str(self.transcript))
        record = {"hook": "ask-to-proceed", "tail": QUESTION, "irreversible": False}
        self.assert_records(record)
        self.run_hook(transcript_path=str(self.transcript))
        self.assert_records(record, record)

    def test_transcript_without_assistant_text_records_nothing(self):
        self.write_transcript(
            {"type": "assistant", "message": {"content": [
                {"type": "tool_use", "text": QUESTION},
            ]}},
            {"type": "user", "message": {"content": [{"type": "text", "text": QUESTION}]}},
        )
        self.run_hook(transcript_path=str(self.transcript))
        self.assert_records()

    def test_unreadable_or_invalid_transcript_is_silent(self):
        self.transcript.write_text("{invalid json\n", encoding="utf-8")
        for path in (self.home / "missing.jsonl", self.home, self.transcript):
            with self.subTest(path=path.name):
                self.run_hook(transcript_path=str(path))
                self.assert_records()

    def test_active_stop_hook_skips_a_reply_that_would_log_both_records(self):
        message = "\n".join((*PROSE[:5], QUESTION))
        self.run_hook(last_assistant_message=message, stop_hook_active=True)
        self.assert_records()
        self.write_transcript({"type": "assistant", "message": {"content": [
            {"type": "text", "text": message},
        ]}})
        self.run_hook(transcript_path=str(self.transcript), stop_hook_active=True)
        self.assert_records()

    def test_invalid_or_non_object_json_is_silent(self):
        for raw in ("", "{invalid json", "[]", "null", "42", '"進めてよいですか？"'):
            with self.subTest(raw=raw):
                self.run_raw(raw)
                self.assert_records()

    def test_missing_fields_and_wrong_types_without_a_reply_are_silent(self):
        self.run_hook()
        self.assert_records()
        self.run_hook(last_assistant_message=[QUESTION], transcript_path=[str(self.transcript)],
                      stop_hook_active={}, session_id=[], cwd=42)
        self.assert_records()

    def test_missing_home_is_silent(self):
        self.run_raw(json.dumps({"last_assistant_message": QUESTION}), include_home=False)
        self.assert_records()

    def test_unwritable_log_is_silent(self):
        self.log.mkdir(parents=True)
        self.run_hook(last_assistant_message=QUESTION)
        self.assertTrue(self.log.is_dir())
        self.assertEqual(list(self.log.iterdir()), [])

    def test_both_records_are_appended_without_rewriting_existing_lines(self):
        self.log.parent.mkdir()
        previous = (
            '{ "hook": "wt-leftover", "worktree": "作業ツリー" }\n'
            '{"hook":"another-hook","session":null}  \n'
        ).encode("utf-8")
        self.log.write_bytes(previous)
        message = "\n".join(("あ" * 199 + "境界", *PROSE[:4], QUESTION))

        self.run_hook(last_assistant_message=message)

        self.assertTrue(self.log.read_bytes().startswith(previous))
        self.assert_records(
            {"hook": "reply-long", "lines": 6, "head": "あ" * 199 + "境"},
            {"hook": "ask-to-proceed", "tail": f"{PROSE[3]}\n{QUESTION}", "irreversible": False},
            skip_lines=2,
        )


class ReplyObserveRegistrationTests(unittest.TestCase):
    def test_stop_registers_observer_and_preserves_existing_entries(self):
        raw = HOOKS.read_bytes()
        hooks = json.loads(raw)["hooks"]
        # 既存エントリは空白や改行も含め、登録前のバイト列と照合する。
        pre_tool_use = b'''    "PreToolUse": [
      {
        "matcher": "Read|Grep|Glob|Bash",
        "hooks": [
          {
            "type": "command",
            "command": "python3",
            "args": ["${CLAUDE_PLUGIN_ROOT}/hooks/claude-path-guard.py"],
            "timeout": 10
          }
        ]
      }
    ]'''
        user_prompt_submit = b'''    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "cat",
            "args": ["${CLAUDE_PLUGIN_ROOT}/context/reply-short.md"],
            "timeout": 10
          }
        ]
      }
    ]'''
        for original in (pre_tool_use, user_prompt_submit):
            self.assertIn(original, raw)
            for event, entries in json.loads(b"{" + original + b"}").items():
                self.assertEqual(hooks[event], entries)

        self.assertIn("Stop", hooks)
        self.assertEqual(len(hooks["Stop"]), 1)
        self.assertEqual(hooks["Stop"][0]["hooks"], [{
            "type": "command",
            "command": "python3",
            "args": ["${CLAUDE_PLUGIN_ROOT}/hooks/reply-observe.py"],
            "timeout": 10,
        }])

    def test_hook_and_plugin_descriptions_mention_both_observations(self):
        for path in (HOOKS, PLUGIN):
            with self.subTest(path=path.name):
                description = json.loads(path.read_text(encoding="utf-8"))["description"]
                self.assertEqual(len(description.strip().splitlines()), 1)
                self.assertNotRegex(description, r"\*\*|__|<\s*(?:b|strong)\b")
                self.assertRegex(description, r"長い|長すぎ|長め|長文|行数|[56５６]\s*行")
                self.assertRegex(description, r"進め|進む|進行|続け|続行|継続|実行|着手")
                self.assertRegex(description, r"確認|質問|尋ね|聞[くい]|問う|可否|よいか|いいか")
                self.assertRegex(description, r"記録|ログに残")


if __name__ == "__main__":
    unittest.main()
