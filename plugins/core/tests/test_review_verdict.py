"""review-verdict CLI を一時 Git リポジトリで検証する。"""

from datetime import date
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "skills/codex-handoff/scripts/review-verdict"


class ReviewVerdictTests(unittest.TestCase):
    def test_add_and_stats(self):
        with tempfile.TemporaryDirectory() as tempdir:
            root = Path(tempdir)
            repo = root / "repo"
            repo.mkdir()
            log = root / "logs/review-verdict.tsv"
            env = dict(os.environ, HOME=str(root), REVIEW_VERDICT_LOG=str(log),
                       XDG_CONFIG_HOME=str(root / "config"))
            subprocess.run(
                ["git", "init", "--initial-branch=main"], cwd=repo, env=env,
                capture_output=True, check=True, timeout=15,
            )

            def run_cli(*args):
                result = subprocess.run(
                    [str(SCRIPT), *args], cwd=repo, env=env, capture_output=True,
                    text=True, encoding="utf-8", check=False, timeout=15,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stderr, "")
                return result.stdout.splitlines()

            self.assertEqual(run_cli("stats"), ["記録なし"])
            cases = [
                ("sonnet", "fixed", "入力\tを\n修正", "入力 を 修正"),
                ("sonnet", "wrong", "誤検知", "誤検知"),
                ("sonnet", "minor", "表記", "表記"),
                ("opus", "intentional", "仕様どおり", "仕様どおり"),
                ("opus", "fixed", "引数の修正", "引数の修正"),
            ]
            for model, verdict, summary, _ in cases:
                run_cli("add", verdict, model, summary)

            rows = log.read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(rows), len(cases))
            for row, (model, verdict, _, summary) in zip(rows, cases):
                columns = row.split("\t")
                self.assertEqual(len(columns), 6)
                date.fromisoformat(columns[0])
                self.assertEqual(columns[1:], ["repo", "main", model, verdict, summary])

            self.assertEqual(run_cli("stats"), [
                "sonnet 件数=3 fixed=1 wrong=1 intentional=0 minor=1 雑音=66%",
                "opus 件数=2 fixed=1 wrong=0 intentional=1 minor=0 雑音=50%",
                "全体 件数=5 fixed=2 wrong=1 intentional=1 minor=1 雑音=60%",
            ])


if __name__ == "__main__":
    unittest.main()
