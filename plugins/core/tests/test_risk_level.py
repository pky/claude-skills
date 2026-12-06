"""risk-level CLI を一時 Git リポジトリで検証する。"""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "skills/codex-handoff/scripts/risk-level"


class RiskLevelTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.root = Path(self.tempdir.name)
        self.repo = self.root / "repo"
        self.log = self.root / "logs/risk-level.tsv"
        self.env = dict(os.environ, HOME=str(self.root), RISK_LEVEL_LOG=str(self.log),
                        XDG_CONFIG_HOME=str(self.root / "config"))
        self.env.pop("RISK_LEVEL_MAX_LINES", None)
        self.init_repo()

    def init_repo(self):
        self.repo.mkdir()
        self.git("init", "--initial-branch=main")
        self.git("config", "user.name", "Risk Level Test")
        self.git("config", "user.email", "test@example.invalid")
        self.git("commit", "--allow-empty", "-m", "Initial commit")

    def git(self, *args, stdin=None):
        return subprocess.run(
            ["git", *args], cwd=self.repo, env=self.env, input=stdin, capture_output=True,
            text=True, encoding="utf-8", check=True, timeout=15,
        ).stdout.strip()

    def run_cli(self, *args, cwd=None, **env):
        return subprocess.run(
            [str(SCRIPT), *args], cwd=self.repo if cwd is None else cwd,
            env=dict(self.env, **env), capture_output=True, text=True,
            encoding="utf-8", check=False, timeout=15,
        )

    def assert_success(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, "")
        return result.stdout.splitlines()

    def write_file(self, name, content="sample\n"):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def test_auth_service_is_high_and_requires_audit(self):
        path = "src/AuthService.swift"
        self.write_file(path, "before\n")
        self.git("add", "--", path)
        self.git("commit", "-m", "Add service")
        self.write_file(path, "after\n")

        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: yes", "lines: 2", f"path: {path} (auth)",
        ])

    def test_camel_case_auth_is_matched_after_a_word_ending_in_o(self):
        self.write_file("src/AudioAuthService.swift")
        self.write_file("src/OAuthCallback.swift")

        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: yes", "lines: 2",
            "path: src/AudioAuthService.swift (auth)", "path: src/OAuthCallback.swift (auth)",
        ])

    def test_partial_words_and_ignored_files_are_low(self):
        for path in ("docs/authors.md", "src/author.ts", "src/asynchronous.ts", "src/roleplay.ts"):
            self.write_file(path)
            self.git("add", "--", path)
        self.write_file(".gitignore", "functions/\n")
        self.write_file("functions/ignored.ts")
        self.write_file("src/functions.ts")

        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "low", "security-audit: no", "lines: 6",
        ])

    def test_permission_billing_sync_and_migration_paths_are_high(self):
        for path, category, audit in (
            ("src/AccountRoles.swift", "permission", "yes"),
            ("src/StoreKitAdapter.swift", "billing", "no"),
            ("src/SyncEngine.swift", "sync", "no"),
            ("src/DeleteMigration.swift", "data", "no"),
        ):
            with self.subTest(path=path):
                self.write_file(path)
                self.assertEqual(self.assert_success(self.run_cli("main")), [
                    "high", f"security-audit: {audit}", "lines: 1",
                    f"path: {path} ({category})",
                ])
                (self.repo / path).unlink()

    def test_data_deletion_path_alone_is_high(self):
        for name in ("DeleteAccount", "DeletionJob", "DeletesQueue", "PurgeRecords"):
            path = f"src/{name}.swift"
            with self.subTest(path=path):
                self.write_file(path)
                self.assertEqual(self.assert_success(self.run_cli("main")), [
                    "high", "security-audit: no", "lines: 1", f"path: {path} (data)",
                ])
                (self.repo / path).unlink()

    def test_four_hundred_lines_are_low_and_four_hundred_one_are_high(self):
        path = "src/view.txt"
        self.write_file(path, "sample\n" * 400)
        self.git("add", "--", path)
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "low", "security-audit: no", "lines: 400",
        ])

        self.write_file(path, "sample\n" * 401)
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: no", "lines: 401", "size: 401 > 400",
        ])

    def test_counts_committed_staged_and_unstaged_lines_from_default_merge_base(self):
        self.git("branch", "base")
        self.git("switch", "base")
        self.write_file("upstream.txt", "upstream\n" * 50)
        self.git("add", "--", "upstream.txt")
        self.git("commit", "-m", "Advance upstream")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.git("switch", "main")
        self.write_file("src/committed.txt", "committed\n" * 2)
        self.git("add", "--", "src/committed.txt")
        self.git("commit", "-m", "Add committed lines")
        self.write_file("src/staged.txt", "staged\n")
        self.git("add", "--", "src/staged.txt")
        self.write_file("src/staged.txt", "unstaged\n" * 2)
        self.write_file("src/untracked.txt", "untracked\n" * 50)

        self.assertEqual(self.assert_success(self.run_cli(
            cwd=self.repo / "src", RISK_LEVEL_MAX_LINES="3",
        )), ["high", "security-audit: no", "lines: 54", "size: 54 > 3"])

    def test_empty_diff_is_low(self):
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "low", "security-audit: no", "lines: 0",
        ])

    def test_deleted_migration_file_is_high_and_counts_removed_lines(self):
        path = "db/migrations/DeleteObsoleteRecords.sql"
        self.write_file(path)
        self.git("add", "--", path)
        self.git("commit", "-m", "Add migration")
        (self.repo / path).unlink()

        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: no", "lines: 1", f"path: {path} (data)",
        ])

    def test_missing_base_and_no_merge_base_exit_two_with_reason(self):
        unrelated = self.git("commit-tree", "HEAD^{tree}", "-m", "Unrelated root")
        for base in ("missing-base", unrelated):
            with self.subTest(base=base):
                result = self.run_cli(base)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")
                self.assertIn(base, result.stderr)
                self.assertEqual(len(result.stderr.splitlines()), 1)
        self.assertFalse(self.log.exists())

    def test_outside_repository_exits_two_with_reason(self):
        result = self.run_cli("main", cwd=self.root)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(result.stdout, "")
        self.assertEqual(len(result.stderr.splitlines()), 1)

    def test_rules_are_high_and_require_audit(self):
        for path in ("firestore.rules", "rules/storage.rules", "db/database.rules.json"):
            with self.subTest(path=path):
                self.write_file(path)
                self.assertEqual(self.assert_success(self.run_cli("main")), [
                    "high", "security-audit: yes", "lines: 1", f"path: {path} (rules)",
                ])
                (self.repo / path).unlink()

    def test_audit_only_paths_remain_low(self):
        cases = (
            ("functions/src/index.ts", "functions"),
            ("src/WKWebViewController.swift", "webview"),
            ("src/DeepLinkHandler.swift", "deeplink"),
            ("App.entitlements", "deeplink"),
            ("config/.env", "env"),
            ("config/.env.local", "env"),
        )
        for index, (path, category) in enumerate(cases):
            with self.subTest(path=path):
                self.repo = self.root / f"audit-{index}"
                self.init_repo()
                if category == "env":
                    blob = self.git("hash-object", "-w", "--stdin", stdin="sample\n")
                    self.git("update-index", "--add", "--cacheinfo", f"100644,{blob},{path}")
                    self.git("update-index", "--skip-worktree", "--", path)
                else:
                    self.write_file(path)

                result = self.run_cli(
                    "main", RISK_LEVEL_LOG=str(self.log.with_name(f"audit-{index}.tsv")),
                )
                found = subprocess.run(
                    ["find", str(self.root), "-name", ".env*", "-print"],
                    capture_output=True, text=True, encoding="utf-8", check=True, timeout=15,
                )
                self.assertEqual(found.stdout, "")
                self.assertEqual(self.assert_success(result), [
                    "low", "security-audit: yes", "lines: 1", f"path: {path} ({category})",
                ])

    def test_untracked_login_path_is_high_and_counts_its_lines(self):
        self.write_file("src/LoginView.swift", "sample\n" * 401)
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: yes", "lines: 401", "path: src/LoginView.swift (auth)",
            "size: 401 > 400",
        ])

    def test_auth_token_pairs_and_prefixes(self):
        paths = (
            "sign-in.tsx", "sign_up_controller.rb", "middleware/authenticate.ts",
            "Authenticator.swift", "AuthorizedClient.swift", "OAuth2Client.swift",
            "Auth0Provider.tsx", "PasswordReset.swift",
        )
        for path in paths:
            self.write_file(path, "")
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: yes", "lines: 0",
            *(f"path: {path} (auth)" for path in sorted(paths)),
        ])

    def test_unrelated_auth_and_sync_words_stay_low(self):
        for path in ("Authorship.swift", "Authored.swift", "Synchronous.swift"):
            self.write_file(path, "")
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "low", "security-audit: no", "lines: 0",
        ])

    def test_retry_policy_path_alone_is_low_without_audit(self):
        self.write_file("src/RetryPolicy.swift")
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "low", "security-audit: no", "lines: 1",
        ])

    def test_invoice_boundary_and_receipt_token(self):
        self.write_file("src/CatalogInvoice.swift", "")
        self.write_file("src/ReceiptValidator.swift", "")
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: no", "lines: 0",
            "path: src/CatalogInvoice.swift (billing)", "path: src/ReceiptValidator.swift (billing)",
        ])

    def test_synchronizer_prefix(self):
        self.write_file("DataSynchronizer.swift", "")
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: no", "lines: 0", "path: DataSynchronizer.swift (sync)",
        ])

    def test_rules_suffix(self):
        self.write_file("firestore-prod.rules", "")
        self.write_file("firestore.staging.rules", "")
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: yes", "lines: 0",
            "path: firestore-prod.rules (rules)", "path: firestore.staging.rules (rules)",
        ])

    def test_deeplink_and_webview_token_pairs(self):
        self.write_file("deep_link_handler.dart", "")
        self.write_file("web_view_page.dart", "")
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "low", "security-audit: yes", "lines: 0",
            "path: deep_link_handler.dart (deeplink)", "path: web_view_page.dart (webview)",
        ])

    def test_document_paths_are_excluded_but_lines_are_counted(self):
        self.write_file("docs/migration-guide.md")
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "low", "security-audit: no", "lines: 1",
        ])

        for path in ("README-sync.md", "docs/auth.mdx", "docs/billing.md", "permissions.rst"):
            self.write_file(path)
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "low", "security-audit: no", "lines: 5",
        ])

    def test_functions_requirements_path_alone_requires_audit(self):
        self.write_file("functions/requirements.txt")
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "low", "security-audit: yes", "lines: 1",
            "path: functions/requirements.txt (functions)",
        ])

    def test_untracked_text_can_exceed_line_limit(self):
        self.write_file("src/view.swift", "sample\n" * 400 + "last line")
        (self.repo / "image.bin").write_bytes(b"binary\x00content\n")
        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: no", "lines: 401", "size: 401 > 400",
        ])

    def test_rename_checks_original_path_and_binary_counts_zero(self):
        self.write_file("src/Auth Service.swift")
        self.git("add", "--", "src/Auth Service.swift")
        self.git("commit", "-m", "Add authenticated service")
        self.git("mv", "src/Auth Service.swift", "src/view.swift")
        (self.repo / "image.bin").write_bytes(b"binary\x00content")
        self.git("add", "--", "image.bin")

        self.assertEqual(self.assert_success(self.run_cli("main")), [
            "high", "security-audit: yes", "lines: 0", "path: src/Auth Service.swift (auth)",
        ])

    def test_log_appends_one_row_per_result_and_counts_distinct_paths(self):
        self.write_file("functions/src/AuthMiddleware.ts")
        for count in (1, 2):
            with self.subTest(count=count):
                output = self.assert_success(self.run_cli("main"))
                self.assertCountEqual(output[3:], [
                    "path: functions/src/AuthMiddleware.ts (auth)",
                    "path: functions/src/AuthMiddleware.ts (functions)",
                ])
                rows = self.log.read_text(encoding="utf-8").splitlines()
                self.assertEqual(len(rows), count)
                timestamp, *fields = rows[-1].split("\t")
                self.assertRegex(timestamp, r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
                self.assertEqual(fields, [
                    "repo", "main", "main", self.git("rev-parse", "--short", "HEAD"),
                    "high", "yes", "1", "1",
                ])

    def test_log_write_failure_warns_without_changing_result(self):
        self.log.mkdir(parents=True)
        result = self.run_cli("main")

        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout.splitlines(), ["low", "security-audit: no", "lines: 0"])
        self.assertEqual(len(result.stderr.splitlines()), 1)
        self.assertIn(str(self.log), result.stderr)


if __name__ == "__main__":
    unittest.main()
