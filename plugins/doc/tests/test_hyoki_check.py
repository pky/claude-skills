"""表記検査 CLI の公開契約を検証する。"""

import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "skills/hyoki/scripts/hyoki-check"
SAMPLE = """コンピュータを使う。
ＡＢＣを入力する。
3ヶ月後に確認する。
サーバを起動する。

```text
コンピュータを使う。
```
"""


class HyokiCheckTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.root = Path(self.tempdir.name).resolve()

    def run_cli(self, *paths, **env):
        return subprocess.run(
            [str(SCRIPT), *map(str, paths)],
            env={**os.environ, **env}, capture_output=True, text=True,
            encoding="utf-8", check=False,
        )

    def assert_error(self, result, reason):
        self.assertEqual(result.returncode, 1, result.stderr or result.stdout)
        [line] = result.stderr.splitlines()
        self.assertIn(reason, line)

    def test_reports_jtf_violations_with_line_numbers_and_skips_code_block(self):
        path = self.root / "sample.MD"
        path.write_text(SAMPLE, encoding="utf-8")
        text_path = self.root / "[見本].txt"
        text_path.write_text("ＡＢＣを入力する。\n", encoding="utf-8")
        plain_path = self.root / "plain"
        plain_path.write_text("3ヶ月後に確認する。\n", encoding="utf-8")

        result = self.run_cli(path, text_path, plain_path)

        self.assertEqual(result.returncode, 1, result.stderr or result.stdout)
        self.assertEqual(result.stderr, "")
        expected = (
            (path, 1, "2.1.6.カタカナの長音"),
            (path, 2, "2.1.9.アルファベット"),
            (path, 3, "2.2.3.一部の助数詞の表記"),
            (path, 4, "2.1.6.カタカナの長音"),
            (text_path, 1, "2.1.9.アルファベット"),
            (plain_path, 1, "2.2.3.一部の助数詞の表記"),
        )
        for file, line, rule in expected:
            with self.subTest(file=file.name, line=line):
                self.assertRegex(
                    result.stdout, rf"{re.escape(str(file))}:{line}:\d+:.*jtf-style/{re.escape(rule)}",
                )
        self.assertNotRegex(result.stdout, rf"{re.escape(str(path))}:7:\d+:")
        self.assertEqual(path.read_text(encoding="utf-8"), SAMPLE)

    def test_missing_file_exits_with_one_line_reason(self):
        path = self.root / "missing.md"
        self.assert_error(self.run_cli(path), path.name)

    def test_failed_download_exits_with_one_line_reason(self):
        path = self.root / "sample.txt"
        path.write_text("確認する。\n", encoding="utf-8")

        result = self.run_cli(
            path, HYOKI_CACHE=str(self.root / "cache"),
            npm_config_registry="http://127.0.0.1:1/",
            npm_config_fetch_retries="0", npm_config_fetch_timeout="3000",
        )

        self.assert_error(result, "textlint を取得できません")


if __name__ == "__main__":
    unittest.main()
