from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "skills/html-report/scripts/check_report.py"


class CheckReportTests(unittest.TestCase):
    def test_svg_image_and_video_poster_references(self):
        references = (
            '<svg><g><image href="{value}"/></g></svg>',
            '<svg><image xlink:href="{value}"/></svg>',
            '<video poster="{value}"></video>',
        )
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "report.html"
            for reference in references:
                for value in ("a.png", "https://example.test/a.png", "data:image/png;base64,AA==", "#image"):
                    with self.subTest(reference=reference, value=value):
                        path.write_text(
                            reference.format(value=value)
                            + '<button id="copy"></button><div id="copy-output"></div>'
                            + '<span id="copy-status"></span><script>document.getElementById("copy-output")</script>',
                            encoding="utf-8",
                        )
                        result = subprocess.run(
                            ["python3", str(SCRIPT), str(path)],
                            capture_output=True, text=True, encoding="utf-8", check=False,
                        )
                        if value.startswith(("data:", "#")):
                            self.assertEqual(result.returncode, 0, result.stdout)
                            self.assertEqual(result.stdout.strip(), "PASS")
                        else:
                            self.assertEqual(result.returncode, 1, result.stdout)
                            self.assertIn("FAIL:", result.stdout)
                            self.assertIn("外部参照", result.stdout)
                            self.assertIn(value, result.stdout)
