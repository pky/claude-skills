"""ロール別トークン使用量を集計する CLI の公開仕様を検証する。"""

import json
from pathlib import Path
import re
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "skills/retro/scripts/usage_by_role.py"
SINCE = "2026-11-09T12:00:00Z"
RECENT = "2026-11-15T12:00:00Z"
UNTIL = "2026-11-16T12:00:00Z"
OPUS = "claude-opus-5-5"
SONNET = "claude-sonnet-test"
UNKNOWN_MODEL = "unpriced-model"


class UsageByRoleTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        directory = Path(self.tempdir.name)
        self.root = directory / "projects"
        self.root.mkdir()
        self.prices = directory / "prices.json"
        self.prices.write_text(json.dumps({
            OPUS: {
                "input": 6, "cache_write_5m": 7, "cache_write_1h": 11,
                "cache_read": 2, "output": 17,
            },
            SONNET: {
                "input": 3, "cache_write_5m": 4, "cache_write_1h": 5,
                "cache_read": 1, "output": 9,
            },
        }), encoding="utf-8")

    def assistant(self, message_id, *, model=OPUS, timestamp=RECENT, **usage):
        return {
            "type": "assistant",
            "timestamp": timestamp,
            "message": {"id": message_id, "model": model, "usage": usage},
        }

    def write_log(self, records, *, session="session-a", subagent=False):
        project = self.root / "project-a"
        if subagent:
            path = project / session / "subagents/agent-x.jsonl"
        else:
            path = project / f"{session}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(
            (record if isinstance(record, str) else json.dumps(record)) + "\n"
            for record in records
        ), encoding="utf-8")
        return path

    def run_cli(self, *args, json_output=True):
        command = ["python3", str(SCRIPT), "--root", str(self.root),
                   "--since", SINCE, "--until", UNTIL, "--prices", str(self.prices)]
        if json_output:
            command.append("--json")
        return subprocess.run(
            command + list(args),
            capture_output=True, text=True, encoding="utf-8", check=False,
        )

    def extract(self, *args):
        result = self.run_cli(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_counts_each_message_once_and_keeps_first_usage(self):
        self.write_log([
            self.assistant("msg-a", input_tokens=7, output_tokens=3),
            self.assistant("msg-a", input_tokens=7, output_tokens=3),
            self.assistant("msg-a", input_tokens=100, output_tokens=100),
            self.assistant("msg-b", input_tokens=2),
        ])
        row, = self.extract()["rows"]
        self.assertEqual((row["messages"], row["input"], row["output"]), (2, 9, 3))

    def test_deduplicates_fork_messages_and_attributes_them_to_main(self):
        copied = self.assistant("msg-copied", input_tokens=7)
        self.write_log([copied, self.assistant("msg-fork", input_tokens=3)], subagent=True)
        self.write_log([copied])

        rows = self.extract()["rows"]
        self.assertCountEqual(
            [(row["role"], row["messages"], row["input"]) for row in rows],
            [("main", 1, 7), ("subagent", 1, 3)],
        )

    def test_counts_each_message_without_a_string_id(self):
        without_id = self.assistant(None, input_tokens=2)
        del without_id["message"]["id"]
        self.write_log([
            without_id,
            without_id,
            self.assistant(123, input_tokens=3),
            self.assistant(123, input_tokens=3),
        ])

        rows = self.extract()["rows"]
        self.assertEqual([(row["messages"], row["input"]) for row in rows], [(4, 10)])

    def test_invalid_usage_fields_count_as_zero_and_keep_processing(self):
        for invalid in ("7", 2.5, True, None, -7):
            with self.subTest(invalid=invalid):
                self.write_log([
                    self.assistant(
                        "msg-invalid", input_tokens=invalid, cache_creation_input_tokens=invalid,
                        cache_read_input_tokens=invalid, output_tokens=invalid,
                    ),
                    self.assistant(
                        "msg-valid", input_tokens=2, cache_creation_input_tokens=3,
                        cache_read_input_tokens=5, output_tokens=7,
                    ),
                ])
                row, = self.extract()["rows"]
                self.assertEqual(
                    (row["messages"], row["input"], row["cache_write"],
                     row["cache_read"], row["output"]),
                    (2, 2, 3, 5, 7),
                )

    def test_reads_subagent_role_from_sibling_metadata(self):
        self.write_log([self.assistant("msg-main", input_tokens=10)])
        path = self.write_log([self.assistant("msg-agent", input_tokens=20)], subagent=True)
        path.with_suffix(".meta.json").write_text(
            json.dumps({"agentType": "fresh-reviewer"}), encoding="utf-8",
        )

        rows = self.extract()["rows"]
        self.assertCountEqual(
            [(row["role"], row["model"], row["input"]) for row in rows],
            [("main", OPUS, 10), ("fresh-reviewer", OPUS, 20)],
        )

    def test_subagent_role_defaults_when_metadata_is_missing_or_has_no_agent_type(self):
        for session, has_metadata in (("session-a", False), ("session-b", True)):
            path = self.write_log(
                [self.assistant(f"msg-{session}", output_tokens=4)], session=session, subagent=True,
            )
            if has_metadata:
                path.with_suffix(".meta.json").write_text("{}", encoding="utf-8")

        row, = self.extract()["rows"]
        self.assertEqual((row["role"], row["messages"], row["output"]), ("subagent", 2, 8))

    def test_since_includes_boundary_and_until_excludes_boundary(self):
        self.write_log([
            self.assistant("before", timestamp="2026-11-09T11:59:59Z", input_tokens=100),
            self.assistant("since", timestamp=SINCE, input_tokens=10),
            self.assistant("inside", timestamp=RECENT, input_tokens=20),
            self.assistant("until", timestamp=UNTIL, input_tokens=200),
            self.assistant("after", timestamp="2026-11-16T12:00:01Z", input_tokens=400),
        ])
        row, = self.extract()["rows"]
        self.assertEqual((row["messages"], row["input"]), (2, 30))

    def test_skips_invalid_json_and_keeps_processing_later_lines(self):
        self.write_log([
            self.assistant("msg-a", input_tokens=2),
            '{"type": "assistant",',
            self.assistant("msg-b", input_tokens=5),
        ])
        row, = self.extract()["rows"]
        self.assertEqual((row["messages"], row["input"]), (2, 7))

    def test_skips_non_assistant_lines_and_assistant_lines_without_usage(self):
        user = self.assistant("msg-user", input_tokens=100)
        user["type"] = "user"
        without_usage = self.assistant("msg-no-usage")
        del without_usage["message"]["usage"]
        self.write_log([user, without_usage, self.assistant("msg-valid", input_tokens=8)])

        row, = self.extract()["rows"]
        self.assertEqual((row["messages"], row["input"], row["output"]), (1, 8, 0))

    def test_skips_synthetic_messages(self):
        self.write_log([
            self.assistant("msg-synthetic", model="<synthetic>", input_tokens=50),
            self.assistant("msg-real", input_tokens=5),
        ])
        row, = self.extract()["rows"]
        self.assertEqual((row["model"], row["messages"], row["input"]), (OPUS, 1, 5))

    def test_cache_write_bills_each_ttl_and_combines_token_counts(self):
        breakdown = {
            "ephemeral_5m_input_tokens": 200_000,
            "ephemeral_1h_input_tokens": 100_000,
        }
        for aggregate in ({}, {"cache_creation_input_tokens": 300_000}):
            with self.subTest(aggregate=aggregate):
                self.write_log([
                    self.assistant("msg-a", cache_creation=breakdown, **aggregate),
                ])
                row, = self.extract()["rows"]
                self.assertEqual(row["cache_write"], 300_000)
                self.assertAlmostEqual(row["cost_usd"], 2.5)

    def test_cache_write_without_breakdown_uses_one_hour_price(self):
        self.write_log([self.assistant("msg-a", cache_creation_input_tokens=200_000)])

        row, = self.extract()["rows"]
        self.assertEqual(row["cache_write"], 200_000)
        self.assertAlmostEqual(row["cost_usd"], 2.2)

    def test_legacy_cache_write_price_exits_two_and_names_missing_key(self):
        self.prices.write_text(json.dumps({
            OPUS: {"input": 6, "cache_write": 11, "cache_read": 2, "output": 17},
        }), encoding="utf-8")
        self.write_log([self.assistant("msg-a", cache_creation_input_tokens=200_000)])

        result = self.run_cli()
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertRegex(result.stderr + result.stdout, r"\bcache_write_(?:5m|1h)\b")

    def test_unknown_model_keeps_usage_and_warns_once(self):
        self.write_log([self.assistant("msg-a", model=UNKNOWN_MODEL, input_tokens=12)])
        self.write_log(
            [self.assistant("msg-b", model=UNKNOWN_MODEL, input_tokens=34)], subagent=True,
        )

        result = self.run_cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        rows = json.loads(result.stdout)["rows"]
        self.assertCountEqual(
            [(row["role"], row["model"], row["messages"], row["input"]) for row in rows],
            [("main", UNKNOWN_MODEL, 1, 12), ("subagent", UNKNOWN_MODEL, 1, 34)],
        )
        for row in rows:
            self.assertIn(row["cost_usd"], (None, "unknown"))
        self.assertEqual(
            sum(UNKNOWN_MODEL in line for line in result.stderr.splitlines()), 1, result.stderr,
        )

    def test_totals_exclude_unknown_price_rows_and_report_their_count(self):
        self.write_log([self.assistant("msg-known", input_tokens=1_000_000)])
        self.write_log(
            [self.assistant("msg-unknown-a", model=UNKNOWN_MODEL, input_tokens=1)],
            subagent=True,
        )
        path = self.write_log(
            [self.assistant("msg-unknown-b", model=UNKNOWN_MODEL, input_tokens=2)],
            session="session-b", subagent=True,
        )
        path.with_suffix(".meta.json").write_text(
            json.dumps({"agentType": "fresh-reviewer"}), encoding="utf-8",
        )

        args = ("--what-if", f"main={SONNET}")
        result = self.extract(*args)
        self.assertEqual(result["total_cost_usd"], 6.0)
        self.assertEqual(result["unknown_rows"], 2)
        self.assertEqual(result["what_if"]["total_cost_usd"], 3.0)

        table = self.run_cli(*args, json_output=False)
        self.assertEqual(table.returncode, 0, table.stderr)
        lines = table.stdout.splitlines()
        self.assertIn("Total cost_usd: 6.000000 (unknown price: 2 rows excluded)", lines)
        self.assertIn("New total cost_usd: 3.000000 (unknown price: 2 rows excluded)", lines)

    def test_what_if_uses_same_token_counts_and_only_changes_requested_role(self):
        self.write_log([self.assistant(
            "msg-a", input_tokens=110_000, cache_creation_input_tokens=230_000,
            cache_read_input_tokens=370_000, output_tokens=410_000,
        )])
        self.write_log([self.assistant("msg-b", output_tokens=810_000)], subagent=True)

        result = self.run_cli("--what-if", f"main={SONNET}", json_output=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        # 現在の main は $10.90、試算後は $5.54。subagent の $13.77 を足すと $19.31。
        for amount in ("10.9", "5.54", "5.36", "19.31"):
            with self.subTest(amount=amount):
                self.assertRegex(result.stdout, rf"(?<![\d.]){re.escape(amount)}0*(?![\d.])")

    def test_what_if_with_unpriced_model_exits_two_and_names_model(self):
        self.write_log([self.assistant("msg-a", input_tokens=7)])
        result = self.run_cli("--what-if", f"main={UNKNOWN_MODEL}")
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn(UNKNOWN_MODEL, result.stderr + result.stdout)

    def test_what_if_without_rows_in_period_exits_two_and_lists_existing_roles(self):
        self.write_log([self.assistant("msg-a", input_tokens=7)])
        self.write_log([self.assistant("msg-b", input_tokens=3)], subagent=True)
        path = self.write_log(
            [self.assistant("msg-earlier", timestamp="2026-11-01T12:00:00Z", input_tokens=5)],
            session="session-b", subagent=True,
        )
        path.with_suffix(".meta.json").write_text(
            json.dumps({"agentType": "fresh-reviewer"}), encoding="utf-8",
        )

        result = self.run_cli("--what-if", f"fresh-reviewer={SONNET}")
        self.assertEqual(result.returncode, 2, result.stderr)
        diagnostic = result.stderr + result.stdout
        for role in ("main", "subagent"):
            with self.subTest(role=role):
                self.assertRegex(diagnostic, rf"\b{role}\b")

    def test_json_output_has_contract_keys_and_costs(self):
        self.write_log([self.assistant(
            "msg-a", input_tokens=110_000, cache_creation_input_tokens=230_000,
            cache_read_input_tokens=370_000, output_tokens=410_000,
        )])
        result = self.extract()
        self.assertEqual(set(result), {"rows", "total_cost_usd", "unknown_rows", "what_if"})
        self.assertEqual(result["unknown_rows"], 0)
        row, = result["rows"]
        self.assertEqual(set(row), {
            "role", "model", "messages", "input", "cache_write", "cache_read", "output", "cost_usd",
        })
        self.assertEqual(
            (row["input"], row["cache_write"], row["cache_read"], row["output"]),
            (110_000, 230_000, 370_000, 410_000),
        )
        self.assertAlmostEqual(row["cost_usd"], 10.90)
        self.assertAlmostEqual(result["total_cost_usd"], 10.90)


if __name__ == "__main__":
    unittest.main()
