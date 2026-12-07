"""会話記録のロール判定とコンテキスト集計を検証する。"""

import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "skills/retro/scripts/context_stats.py"
BEFORE = "2026-11-09T11:59:59Z"
SINCE = "2026-11-09T12:00:00Z"
RECENT = "2026-11-15T12:00:00Z"
UNTIL = "2026-11-16T12:00:00Z"


def assistant(message_id, *, timestamp=RECENT, model="claude-test", **usage):
    return dict(type="assistant", timestamp=timestamp,
                message=dict(id=message_id, model=model, usage=usage))


def event(event_type, *, timestamp=RECENT, **payload):
    return dict(type="event_msg", timestamp=timestamp, payload=dict(type=event_type, **payload))


def request(context, total, *, timestamp=RECENT, **last_usage):
    return event("token_count", timestamp=timestamp, info=dict(
        last_token_usage=dict(input_tokens=context, **last_usage),
        total_token_usage=dict(total_tokens=total),
    ))


class ContextStatsTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.claude = Path(directory.name) / "projects"
        self.codex = Path(directory.name) / "sessions"

    def write_log(self, path, records):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(
            (record if isinstance(record, str) else json.dumps(record)) + "\n"
            for record in records
        ), encoding="utf-8")

    def extract(self, *args):
        result = subprocess.run(
            ["python3", "-I", str(SCRIPT), "--claude-root", str(self.claude),
             "--codex-root", str(self.codex), "--since", SINCE, "--until", UNTIL, *args],
            capture_output=True, text=True, encoding="utf-8", check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, "")
        return json.loads(result.stdout)

    def test_role_precedence(self):
        spec = importlib.util.spec_from_file_location("context_stats", SCRIPT)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        cases = (
            ("", "Role: worker (implementer). Read /x/impl-task-3.md. HEAD is abc123 (RED).",
             "implementation"),
            ("", "Read /x/issue18-red.md and do exactly what it says.", "test"),
            ("/root/review_contract_tests", "", "review"),
            ("/root/pr2_red_tests", "", "test"),
            ("/root/implement_green", "", "implementation"),
            ("/root/red2", "  Review the code changes against the base branch 'main'. Tests only.",
             "review"),
            ("", "今日の作業は？", "other"),
            ("", "あなたはテスト作成担当。実装者は別にいる。", "test"),
            ("/root/review", "You are the TEST AUTHOR. Refer to /x/impl.md.", "test"),
            ("", "Read `plans/overview.md`, `plans/impl2.md`, then `plans/test.md`.",
             "implementation"),
            ("", "HEAD is abc123 (RED).", "other"),
            ("", "The test writer already added tests. You are the worker; make them green. "
             "Read /x/impl-task.md", "implementation"),
            ("", "Do not ask the reviewer; implement foo", "implementation"),
            ("", "Role: worker (implementation only).", "implementation"),
            ("", "You are the test author: write RED tests only", "test"),
            ("", "TESTS ONLY. Read /x/impl.md.", "test"),
            ("", "あなたはPKPane(macOS用ファイラ)の実装者。", "implementation"),
            ("", "You're the implementer. あなたはレビュアー。", "implementation"),
            ("", "You are the worker。 Ask the test author.", "other"),
            ("", "Role:\nreviewer. Implement foo.", "implementation"),
            ("", "あなたは作業者。テスト作成者に聞いてください。", "other"),
            ("", "You are the worker; the reviewer will check later. Implement x", "implementation"),
            ("", "あなたは作業者；レビュアーが後で見ます。この機能を実装してください", "implementation"),
            ("", "Role:" + " " * 60 + "reviewer. Implement foo.", "review"),
            ("", "Role:" + " " * 61 + "reviewer. Implement foo.", "implementation"),
            ("", "あなたは" + " " * 80 + "テスト作成者。", "test"),
            ("", "あなたは" + " " * 81 + "テスト作成者。", "other"),
            ("", "Fix the review feedback in PR 3", "implementation"),
            ("/root/fix_review_comments", "", "implementation"),
            ("/root/pr5_review_fixes", "", "implementation"),
            ("/root/reviewer-fix2", "", "implementation"),
            ("", "Read /x/review-fix.md and implement", "implementation"),
            ("", "Address the review comments", "implementation"),
            ("", "レビュー指摘に対応してください", "implementation"),
            ("", "Please fix the issue found in the review.", "implementation"),
            ("", "Please review the prefix.", "review"),
        )
        for agent_path, instruction, expected in cases:
            with self.subTest(agent_path=agent_path, instruction=instruction):
                self.assertEqual(module.role_of(agent_path, instruction), expected)

    def test_codex_period_deduplication_roles_and_context(self):
        self.write_log(self.codex / "2026/11/15/main.jsonl", [
            event("user_message", message="Role: worker (implementer). HEAD is abc123 (RED).",
                  timestamp=BEFORE),
            event("user_message", message="You are a reviewer."),
            request(1, 7, timestamp=BEFORE),
            request(49_999, 7, timestamp=SINCE),
            request(50_000, 8, timestamp=SINCE, output_tokens=3,
                    cached_input_tokens=45_000, total_tokens=50_010),
            request(50_000, 8, output_tokens=3, cached_input_tokens=45_000, total_tokens=50_010),
            request(100_000, 9, output_tokens=7, cached_input_tokens=110_000, total_tokens="bad"),
            request(400_000, 8, timestamp=UNTIL),
            dict(type="compacted", timestamp=SINCE),
            event("context_compacted", timestamp=SINCE),
            dict(type="compacted", timestamp=UNTIL),
        ])
        self.write_log(self.codex / "review.jsonl", [
            dict(type="session_meta", payload=dict(source=dict(subagent=dict(
                thread_spawn=dict(agent_path="/root/review_contract_tests"),
            )))),
            request(200_000, 8, output_tokens=11, cached_input_tokens=150_000),
            event("compacted"),
        ])
        self.write_log(self.codex / "empty.jsonl", [
            request(200_000, 9, timestamp=BEFORE),
            request(0, 10, output_tokens=99),
            request("123", 11, output_tokens=99),
        ])
        result = self.extract("--since", "2026-11-09T12:00:00", "--days", "1")
        self.assertEqual(set(result), {"since", "until", "codex_roles", "context"})
        self.assertEqual(result["since"], "2026-11-09T12:00:00+00:00")
        self.assertEqual(result["until"], "2026-11-16T12:00:00+00:00")
        self.assertEqual(result["codex_roles"], [
            dict(role="test", sessions=0, tokens=0, uncached_input_tokens=0, output_tokens=0),
            dict(role="implementation", sessions=1, tokens=150_017,
                 uncached_input_tokens=5_000, output_tokens=10),
            dict(role="review", sessions=1, tokens=200_011,
                 uncached_input_tokens=50_000, output_tokens=11),
            dict(role="other", sessions=0, tokens=0, uncached_input_tokens=0, output_tokens=0),
        ])
        self.assertEqual(result["context"]["codex"], dict(
            sessions=2, requests=3, tokens=350_028, compactions=1,
            max_context=200_000, median_requests_per_session=1.5,
            buckets=[
                dict(range="0-50k", requests=0, tokens=0),
                dict(range="50k-100k", requests=1, tokens=50_010),
                dict(range="100k-200k", requests=1, tokens=100_007),
                dict(range="200k-400k", requests=1, tokens=200_011),
                dict(range="400k+", requests=0, tokens=0),
            ],
            over_100k_token_share=300_018 / 350_028,
            over_200k_token_share=200_011 / 350_028,
        ))

    def test_claude_main_deduplicates_across_files_and_excludes_subagents(self):
        self.write_log(self.claude / "project-a/session.jsonl", [
            assistant("earlier", timestamp=BEFORE, input_tokens=2),
            assistant("small", timestamp=SINCE, input_tokens=49_999, output_tokens=2),
            assistant("small", input_tokens=400_001),
            assistant("cached", input_tokens=5, cache_creation_input_tokens=20_000,
                      cache_read_input_tokens=29_995, output_tokens=3),
            assistant("synthetic", model="<synthetic>", input_tokens=700_000),
            assistant("until", timestamp=UNTIL, input_tokens=700_000),
            dict(type="system", subtype="compact_boundary", timestamp=RECENT),
        ])
        self.write_log(self.claude / "project-b/session.jsonl", [
            assistant("earlier", input_tokens=400_001),
            assistant("small", input_tokens=400_001),
            assistant("upper", input_tokens=400_000, output_tokens=5),
            assistant("invalid", input_tokens=-1, cache_creation_input_tokens=5.5,
                      cache_read_input_tokens=True, output_tokens="99"),
            dict(type="system", subtype="compact_boundary", timestamp=UNTIL),
        ])
        self.write_log(self.claude / "project-a/session/subagents/agent.jsonl", [
            assistant("subagent", input_tokens=900_000),
            dict(type="system", subtype="compact_boundary", timestamp=RECENT),
        ])
        self.assertEqual(self.extract()["context"]["claude_main"], dict(
            sessions=2, requests=4, tokens=500_009, compactions=1,
            max_context=400_000, median_requests_per_session=2,
            buckets=[
                dict(range="0-50k", requests=2, tokens=50_001),
                dict(range="50k-100k", requests=1, tokens=50_003),
                dict(range="100k-200k", requests=0, tokens=0),
                dict(range="200k-400k", requests=0, tokens=0),
                dict(range="400k+", requests=1, tokens=400_005),
            ],
            over_100k_token_share=400_005 / 500_009,
            over_200k_token_share=400_005 / 500_009,
        ))

    def test_claude_cache_reads_follow_model_and_reused_history(self):
        self.write_log(self.claude / "project-a/session.jsonl", [
            assistant("full", timestamp=SINCE, cache_creation_input_tokens=20,
                      cache_read_input_tokens=10),
            assistant("partial", cache_creation_input_tokens=30, cache_read_input_tokens=35),
            assistant("other-model", model="claude-other", cache_read_input_tokens=100),
            assistant("partial", cache_creation_input_tokens=30, cache_read_input_tokens=95),
            assistant("after-period", timestamp=UNTIL, cache_creation_input_tokens=200,
                      cache_read_input_tokens=45),
            assistant("last", cache_creation_input_tokens=40, cache_read_input_tokens=7),
        ])
        copied_request = assistant("copied", cache_creation_input_tokens=50,
                                   cache_read_input_tokens=5)
        self.write_log(self.claude / "project-b/original.jsonl", [copied_request])
        self.write_log(self.claude / "project-c/resumed.jsonl", [
            copied_request,
            assistant("resumed-next", cache_read_input_tokens=60),
        ])

        default = self.extract()
        self.assertNotIn("cache", default)
        result = self.extract("--cache")
        self.assertEqual(result.pop("cache"), dict(claude_main=dict(
            write_tokens=140, read_tokens=217,
            unread_write_tokens=60, unread_write_share=60 / 140,
        )))
        self.assertEqual(result, default)

    def test_missing_empty_and_malformed_logs_return_empty_aggregates(self):
        empty_dist = dict(
            sessions=0, requests=0, tokens=0, compactions=0, max_context=0,
            median_requests_per_session=None, over_100k_token_share=None,
            over_200k_token_share=None,
            buckets=[dict(range=bucket, requests=0, tokens=0) for bucket in (
                "0-50k", "50k-100k", "100k-200k", "200k-400k", "400k+",
            )],
        )
        expected = dict(
            since="2026-11-09T12:00:00+00:00", until="2026-11-16T12:00:00+00:00",
            codex_roles=[dict(role=role, sessions=0, tokens=0, uncached_input_tokens=0,
                              output_tokens=0) for role in ("test", "implementation", "review", "other")],
            context=dict(claude_main=empty_dist, codex=empty_dist),
        )
        self.assertEqual(self.extract(), expected)
        self.claude.mkdir()
        self.codex.mkdir()
        self.assertEqual(self.extract(), expected)

        self.write_log(self.claude / "project-a/broken.jsonl", [
            '{"type": "assistant",', "null", "[]",
            dict(type="assistant", timestamp=RECENT, message=[]),
            assistant("bad-date", timestamp="invalid", input_tokens=100),
        ])
        self.write_log(self.codex / "broken.jsonl", [
            '{"type": "event_msg",', "true", "[]",
            dict(type="session_meta", payload=dict(source="cli")),
            dict(type="event_msg", timestamp=RECENT, payload=[]),
            event("token_count", info=[]),
            event("token_count", info=dict(last_token_usage=[])),
            request(100, 100, timestamp="invalid"),
        ])
        self.assertEqual(self.extract(), expected)

    def test_unreadable_roots_fail_with_an_error(self):
        if os.geteuid() == 0:
            self.skipTest("root 権限では読み取りを禁止したディレクトリも一覧できる")
        blocked = self.claude.parent / "unreadable"
        blocked.mkdir()
        self.addCleanup(blocked.chmod, 0o700)
        blocked.chmod(0o000)

        for claude_root, codex_root in ((blocked, self.codex), (self.claude, blocked)):
            with self.subTest(claude_root=claude_root.name, codex_root=codex_root.name):
                result = subprocess.run(
                    ["python3", "-I", str(SCRIPT), "--claude-root", str(claude_root),
                     "--codex-root", str(codex_root), "--since", SINCE, "--until", UNTIL],
                    capture_output=True, text=True, encoding="utf-8", check=False,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("会話記録", result.stderr)
                self.assertIn(str(blocked), result.stderr)
                self.assertEqual(result.stdout, "")

    def test_unreadable_subdirectories_fail_with_an_error(self):
        for blocked in (self.claude / "project-a", self.codex / "2026/11/15"):
            with self.subTest(blocked=blocked):
                self.write_log(blocked / "session.jsonl", [])
                invocation = [str(SCRIPT)]
                if os.geteuid() == 0:
                    # root では chmod による拒否が起きないため、一覧時のエラーを再現する。
                    invocation = ["-c", """
import errno
import os
import runpy
import sys

script, blocked, *args = sys.argv[1:]
scandir = os.scandir

def restricted_scandir(path):
    if os.fspath(path) == blocked:
        raise PermissionError(errno.EACCES, os.strerror(errno.EACCES), blocked)
    return scandir(path)

os.scandir = restricted_scandir
sys.argv = [script, *args]
runpy.run_path(script, run_name="__main__")
""", str(SCRIPT), str(blocked)]
                blocked.chmod(0o000)
                try:
                    result = subprocess.run(
                        ["python3", "-I", *invocation, "--claude-root", str(self.claude),
                         "--codex-root", str(self.codex), "--since", SINCE, "--until", UNTIL],
                        capture_output=True, text=True, encoding="utf-8", check=False,
                    )
                finally:
                    blocked.chmod(0o700)

                self.assertNotEqual(result.returncode, 0)
                self.assertIn("会話記録", result.stderr)
                self.assertIn(str(blocked), result.stderr)
                self.assertEqual(result.stdout, "")

    def test_circular_symlinks_are_skipped(self):
        claude_project = self.claude / "project-a"
        codex_day = self.codex / "2026/11/15"
        self.write_log(claude_project / "valid.jsonl", [assistant("valid", input_tokens=100)])
        self.write_log(codex_day / "valid.jsonl", [request(200, 200)])

        for path, is_directory in (
            (self.claude / "loopd", True),
            (claude_project / "loop.jsonl", False),
            (codex_day / "loop.jsonl", False),
        ):
            with self.subTest(path=path):
                path.symlink_to(path.name, target_is_directory=is_directory)
                try:
                    result = self.extract()["context"]
                finally:
                    path.unlink()
                self.assertEqual(result["claude_main"]["requests"], 1)
                self.assertEqual(result["codex"]["requests"], 1)


if __name__ == "__main__":
    unittest.main()
