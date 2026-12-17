import contextlib
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.parse import urlsplit


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "html-share"
REPOSITORY = Path(__file__).resolve().parents[3]


class ShareTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.root = self.directory / "published"
        self.env = {
            **os.environ,
            "HTML_SHARE_ROOT": str(self.root),
            "HTML_SHARE_PORT": "18765",
            "HTML_SHARE_CONTENT_PORT": "18766",
            "TMPDIR": str(self.directory),
        }

        def stop_auto_started_server():
            pid_path = self.directory / f"html-share-{self.env['HTML_SHARE_PORT']}.pid"
            try:
                pid = int(pid_path.read_text(encoding="ascii"))
                os.kill(pid, signal.SIGTERM)
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline:
                    try:
                        state = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0]
                    except (OSError, IndexError):
                        try:
                            state = subprocess.run(
                                ["ps", "-o", "stat=", "-p", str(pid)],
                                capture_output=True,
                                text=True,
                            ).stdout.strip()
                        except OSError:
                            state = ""
                    if state.startswith("Z"):
                        return
                    os.kill(pid, 0)
                    time.sleep(0.05)
            except (FileNotFoundError, ProcessLookupError):
                return
            self.fail(f"自動起動したサーバー（PID {pid}）が終了しませんでした")

        self.addCleanup(stop_auto_started_server)

    def test_ensure_starts_and_reuses_the_server_for_publish(self):
        admin, content = self.available_ports()
        self.env.update(HTML_SHARE_PORT=str(admin), HTML_SHARE_CONTENT_PORT=str(content))

        result = self.run_cli("ensure")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertEqual(self.request(admin, "/")[0], 200)
        self.assertEqual(self.request(content, "/")[0], 404)

        pid_path = self.directory / f"html-share-{admin}.pid"
        pid = pid_path.read_text(encoding="ascii")
        result = self.run_cli("ensure")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertEqual(pid_path.read_text(encoding="ascii"), pid)

        url = urlsplit(self.publish())
        self.assertEqual(url.port, admin)
        self.assertEqual(self.request(admin, url.path)[0], 200)

        plugin = SCRIPT.parent.parent
        hooks = json.loads((plugin / "hooks" / "hooks.json").read_text(encoding="utf-8"))
        hook = hooks["hooks"]["SessionStart"][0]["hooks"][0]
        script, command = hook["args"]
        self.assertEqual(Path(script.replace("${CLAUDE_PLUGIN_ROOT}", str(plugin))), SCRIPT)
        self.assertEqual(command, "ensure")

    def test_open_starts_server_and_opens_listing_url(self):
        admin, content = self.available_ports()
        self.env.update(HTML_SHARE_PORT=str(admin), HTML_SHARE_CONTENT_PORT=str(content))
        browser = self.directory / "record-browser"
        browser.write_text('#!/bin/sh\nprintf "%s\\n" "$1" >> opened-url\n', encoding="utf-8")
        browser.chmod(0o700)
        self.env["BROWSER"] = "./record-browser %s"

        result = self.run_cli("open")
        url_line = f"http://127.0.0.1:{admin}/\n"
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, url_line)
        self.assertEqual((self.directory / "opened-url").read_text(encoding="utf-8"), url_line)
        self.assertEqual(self.request(admin, "/")[0], 200)

    def run_cli(self, *args, cwd=None):
        return subprocess.run(
            [str(SCRIPT), *map(str, args)],
            cwd=cwd or self.directory,
            env=self.env,
            capture_output=True,
            text=True,
            timeout=10,
        )

    def publish(self, filename="report.html", html="<title>報告</title>", *args, cwd=None):
        source = self.directory / filename
        source.write_text(html, encoding="utf-8")
        result = self.run_cli("publish", source, *args, cwd=cwd)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(result.stdout.splitlines()), 1, result.stdout)
        return result.stdout.strip()

    def set_created(self, url, created):
        metadata = self.root / (urlsplit(url).path.removeprefix("/view/") + ".json")
        values = json.loads(metadata.read_text(encoding="utf-8"))
        values["created"] = created
        metadata.write_text(json.dumps(values), encoding="utf-8")

    def request(self, port, path, *, method="GET", headers=None, body=None):
        with contextlib.closing(http.client.HTTPConnection("127.0.0.1", port, timeout=2)) as client:
            client.request(method, path, body=body, headers=headers or {})
            response = client.getresponse()
            return response.status, response.read().decode("utf-8")

    def post(self, port, path, data, *, origin=None, content_type="application/json"):
        headers = {"Content-Type": content_type}
        if origin is not None:
            headers["Origin"] = origin
        return self.request(port, path, method="POST", headers=headers, body=json.dumps(data))

    def available_ports(self):
        with socket.socket() as admin, socket.socket() as content:
            admin.bind(("127.0.0.1", 0))
            content.bind(("127.0.0.1", 0))
            return admin.getsockname()[1], content.getsockname()[1]

    @contextlib.contextmanager
    def serve(self, ports=None):
        admin, content = ports or self.available_ports()
        command = [str(SCRIPT), "serve", "--port", str(admin), "--content-port", str(content)]
        with self.running_http_server(command, (admin, content)):
            yield admin, content

    @contextlib.contextmanager
    def running_http_server(self, command, ports):
        with subprocess.Popen(
            command,
            cwd=self.directory,
            env=self.env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
        ) as process:
            try:
                deadline = time.monotonic() + 5
                while True:
                    if process.poll() is not None:
                        self.fail(f"serve が起動できませんでした\n{process.stderr.read()}")
                    try:
                        for port in ports:
                            self.request(port, "/")
                        break
                    except ConnectionRefusedError:
                        if time.monotonic() >= deadline:
                            self.fail("serve の起動がタイムアウトしました")
                        time.sleep(0.01)
                yield process
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()

    def test_publish_saves_html_and_metadata_and_prints_one_url(self):
        html = '<!doctype html><title>日本語 &amp; &#x2605;</title><p>本文</p>'
        url = self.publish("Daily Report.HTM", html, "--agent", "codex")
        self.assertRegex(url, r"^http://127\.0\.0\.1:18765/view/misc/\d{8}-\d{6}-daily-report$")
        stem = url.rsplit("/", 1)[-1]
        project = self.root / "misc"
        self.assertCountEqual([file.name for file in project.iterdir()], [stem + ".html", stem + ".json"])
        self.assertEqual((project / (stem + ".html")).read_text(encoding="utf-8"), html)
        metadata = json.loads((project / (stem + ".json")).read_text(encoding="utf-8"))
        self.assertEqual(metadata["title"], "日本語 & ★")
        self.assertEqual(metadata["project"], "misc")
        self.assertEqual(metadata["agent"], "codex")
        self.assertEqual(metadata["source"], str(self.directory / "Daily Report.HTM"))
        self.assertRegex(metadata["created"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}")

    def test_publish_twice_preserves_both_versions(self):
        first = self.publish("same.html", "<p>初版</p>", "--project", "demo")
        initial_stem = first.rsplit("/", 1)[-1]
        project = self.root / "demo"
        first_meta = project / (initial_stem + ".json")
        initial_metadata = first_meta.read_bytes()
        second = self.publish("same.html", "<p>第2版</p>", "--project", "demo", "--title", "差し替え")
        self.assertNotEqual(first, second)
        second_stem = second.rsplit("/", 1)[-1]
        if initial_stem[:15] == second_stem[:15]:
            self.assertEqual(second_stem, initial_stem + "-2")
        self.assertEqual((project / (initial_stem + ".html")).read_text(encoding="utf-8"), "<p>初版</p>")
        self.assertEqual(first_meta.read_bytes(), initial_metadata)
        self.assertEqual(json.loads(initial_metadata)["title"], "same")
        self.assertEqual((project / (second_stem + ".html")).read_text(encoding="utf-8"), "<p>第2版</p>")
        self.assertEqual(json.loads((project / (second_stem + ".json")).read_bytes())["title"], "差し替え")

    def test_publish_uses_main_repository_name_from_git_worktree(self):
        main = self.directory / "main-repository"
        worktree = self.directory / "different-worktree-name"
        subprocess.run(
            ["git", "clone", "--shared", "--no-checkout", str(REPOSITORY), str(main)],
            check=True, capture_output=True, timeout=10,
        )
        subprocess.run(
            ["git", "-C", str(main), "worktree", "add", "--detach", "--no-checkout", str(worktree)],
            check=True, capture_output=True, timeout=10,
        )
        url = self.publish(cwd=worktree)
        self.assertIn("/view/main-repository/", url)
        self.assertEqual([path.name for path in self.root.iterdir()], ["main-repository"])

    def test_invalid_publish_leaves_storage_empty(self):
        html = self.directory / "report.html"
        html.write_text("<p>本文</p>", encoding="utf-8")
        txt = self.directory / "report.txt"
        txt.write_text("<p>本文</p>", encoding="utf-8")
        self.root.mkdir()
        for args in [(self.directory / "missing.html",), (txt,), (html, "--project", "../x"),
                     (html, "--project", "a/b"), (html, "--project", "a..b")]:
            with self.subTest(args=args):
                result = self.run_cli("publish", *args)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertEqual(result.stdout, "")
                self.assertTrue(result.stderr.strip())
                self.assertEqual(list(self.root.iterdir()), [])
                self.assertFalse((self.directory / "x").exists())

    def test_listing_sorts_projects_and_pages_and_marks_only_trusted_view_read(self):
        old = self.publish("z.html", "<title>古い報告</title>", "--project", "alpha")
        middle = self.publish("b.html", "<title>別案件の報告</title>", "--project", "zeta")
        new = self.publish("a.html", "<title>新しい報告</title>", "--project", "alpha")
        self.set_created(old, "2026-01-01T10:00:00+00:00")
        self.set_created(middle, "2026-01-02T10:00:00+00:00")
        self.set_created(new, "2026-01-03T10:00:00+00:00")
        new_path = urlsplit(new).path
        with self.serve() as (admin, content):
            status, first = self.request(admin, "/")
            self.assertEqual(status, 200)
            self.assertLess(first.index("新しい報告"), first.index("古い報告"))
            self.assertLess(first.index("古い報告"), first.index("別案件の報告"))
            self.assertEqual(first.count('class="unread"'), 3)

            embedded_path = new_path.replace("/view/", "/p/", 1) + ".html"
            status, view = self.request(admin, new_path, headers={"Sec-Fetch-Site": "same-site"})
            self.assertEqual(status, 200)
            self.assertIn(f'<iframe src="http://127.0.0.1:{content}{embedded_path}"', view)
            sandbox = re.search(r'\bsandbox="([^"]*)"', view)
            self.assertIsNotNone(sandbox)
            self.assertCountEqual(sandbox[1].split(),
                                  ["allow-scripts", "allow-popups", "allow-forms", "allow-modals"])
            self.assertEqual(self.request(content, embedded_path), (200, "<title>新しい報告</title>"))
            self.assertEqual(self.request(admin, "/")[1].count('class="unread"'), 3)

            self.assertEqual(self.request(admin, new_path, headers={"Sec-Fetch-Site": "same-origin"})[0], 200)
            self.assertEqual(self.request(admin, "/")[1].count('class="unread"'), 2)
            self.assertEqual(self.request(admin, urlsplit(old).path)[0], 200)
            self.assertEqual(self.request(admin, "/")[1].count('class="unread"'), 1)

    def test_pinned_project_stays_first_after_restart(self):
        old = self.publish("a.html", "<title>ピン留め対象</title>", "--project", "zeta")
        new = self.publish("b.html", "<title>新着の案件</title>", "--project", "alpha")
        self.set_created(old, "2026-01-01T10:00:00+00:00")
        self.set_created(new, "2026-01-02T10:00:00+00:00")
        with self.serve() as (admin, _):
            status, listing = self.request(admin, "/")
            self.assertEqual(status, 200)
            self.assertLess(listing.index("新着の案件"), listing.index("ピン留め対象"))
            status, _ = self.post(admin, "/api/pin", {"project": "zeta", "pinned": True},
                                  origin=f"http://127.0.0.1:{admin}")
            self.assertIn(status, range(200, 300))
            listing = self.request(admin, "/")[1]
            self.assertLess(listing.index("ピン留め対象"), listing.index("新着の案件"))
        with self.serve() as (admin, _):
            status, listing = self.request(admin, "/")
            self.assertEqual(status, 200)
            self.assertLess(listing.index("ピン留め対象"), listing.index("新着の案件"))
        state = json.loads((self.root / ".state.json").read_bytes())
        self.assertIn("zeta", state["pins"])

    def test_download_saves_the_published_html_without_marking_it_read(self):
        html = "<!doctype html>\r\n<title>日本語の 報告</title>\r\n<p>本文</p>\r\n"
        ports = self.available_ports()
        self.env.update(HTML_SHARE_PORT=str(ports[0]), HTML_SHARE_CONTENT_PORT=str(ports[1]))
        with self.serve(ports) as (admin, _):
            url = urlsplit(self.publish("report.html", html, "--project", "alpha"))
            page_id = url.path.removeprefix("/view/")
            stem = page_id.split("/")[1]
            download_path = f"/download/{page_id}"
            with contextlib.closing(http.client.HTTPConnection("127.0.0.1", admin, timeout=2)) as client:
                client.request("GET", download_path, headers={"Sec-Fetch-Site": "same-origin"})
                response = client.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(response.read(), html.encode("utf-8"))
                self.assertEqual(response.getheader("Content-Type"), "text/html; charset=utf-8")
                self.assertEqual(
                    response.getheader("Content-Disposition"),
                    f'attachment; filename="{stem}.html"; '
                    "filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E%E3%81%AE%20%E5%A0%B1%E5%91%8A.html",
                )
                self.assertEqual(response.getheader("Content-Security-Policy"), "sandbox")
                self.assertEqual(response.getheader("Cache-Control"), "no-store")
                self.assertEqual(response.getheader("X-Content-Type-Options"), "nosniff")

            state_path = self.root / ".state.json"
            if state_path.exists():
                self.assertNotIn(page_id, json.loads(state_path.read_bytes())["read"])
            status, view = self.request(admin, url.path)
            self.assertEqual(status, 200)
            self.assertIn(f'<a href="{download_path}" download>HTML で保存</a>', view)
            for path in ("/download/alpha/missing", f"/download/%2e%2e/{page_id}"):
                with self.subTest(path=path):
                    self.assertEqual(self.request(admin, path)[0], 404)

            metadata = self.root / (page_id + ".json")
            values = json.loads(metadata.read_bytes())
            values["title"] = "safe\u202ehtml\ud800report"
            metadata.write_text(json.dumps(values, ensure_ascii=True), encoding="ascii")
            status, headers = self.get_response_headers(admin, download_path)
            self.assertEqual(status, 200)
            self.assertEqual(
                headers.get("Content-Disposition"),
                f'attachment; filename="{stem}.html"; '
                "filename*=UTF-8''safe-html-report.html",
            )

    def test_state_apis_reject_foreign_and_missing_origins(self):
        url = self.publish()
        page_id = urlsplit(url).path.removeprefix("/view/")
        with self.serve() as (admin, content):
            for path, data in [("/api/read", {"id": page_id}), ("/api/pin", {"project": "misc", "pinned": True})]:
                for origin in [f"http://127.0.0.1:{content}", f"http://example.test:{admin}", None]:
                    with self.subTest(path=path, origin=origin):
                        self.assertEqual(self.post(admin, path, data, origin=origin)[0], 403)
            self.assertFalse((self.root / ".state.json").exists())
            origin = f"http://localhost:{admin}"
            self.assertEqual(self.post(admin, "/api/read", {"id": page_id},
                                       origin=origin, content_type="text/plain")[0], 415)
            self.assertIn(self.post(admin, "/api/read", {"id": page_id}, origin=origin)[0], range(200, 300))
            self.assertNotIn('class="unread"', self.request(admin, "/")[1])

    def test_content_port_rejects_traversal_and_post(self):
        url = self.publish()
        content_path = urlsplit(url).path.replace("/view/", "/p/", 1) + ".html"
        outside = self.directory / "outside.html"
        outside.write_text("<p>保存先の外</p>", encoding="utf-8")
        (self.root / "misc" / "linked.html").symlink_to(outside)
        with self.serve() as (admin, content):
            self.assertEqual(self.request(admin, urlsplit(url).path)[0], 200)
            for path in ["/p/../.state.json", "/p/%2e%2e/.state.json", "/p/misc/%2e%2e%2f.state.json",
                         "/p/misc/linked.html", "/p/", "/", "/api/read"]:
                with self.subTest(path=path):
                    self.assertEqual(self.request(content, path)[0], 404)
            for path in [content_path, "/api/read"]:
                self.assertEqual(self.post(content, path, {})[0], 405)

    def test_listing_and_view_escape_title(self):
        title = '<script>alert(1)</script>'
        url = self.publish("script.html", f"<title>{title}</title>")
        with self.serve() as (admin, _):
            for path in ["/", urlsplit(url).path]:
                with self.subTest(path=path):
                    status, body = self.request(admin, path)
                    self.assertEqual(status, 200)
                    self.assertNotIn(title, body)
                    self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", body)

    def test_plist_is_rejected(self):
        result = self.run_cli("plist")
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn("invalid choice: 'plist'", result.stderr)
        self.assertFalse((self.root / ".bin").exists())

    def test_ensure_does_not_create_bin(self):
        admin, content = self.available_ports()
        self.env.update(HTML_SHARE_PORT=str(admin), HTML_SHARE_CONTENT_PORT=str(content))
        result = self.run_cli("ensure")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.root / ".bin").exists(), "ensure が .bin を作成しました")

    def test_open_does_not_create_bin(self):
        admin, content = self.available_ports()
        self.env.update(HTML_SHARE_PORT=str(admin), HTML_SHARE_CONTENT_PORT=str(content))
        self.env["BROWSER"] = "true %s"
        result = self.run_cli("open")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.root / ".bin").exists(), "open が .bin を作成しました")

    def test_publish_does_not_create_launch_copy(self):
        admin, content = self.available_ports()
        self.env.update(HTML_SHARE_PORT=str(admin), HTML_SHARE_CONTENT_PORT=str(content))
        self.root.mkdir()
        self.publish()
        self.assertNotIn(".bin", [entry.name for entry in self.root.iterdir()])

    def test_ensure_replaces_an_old_server(self):
        admin, content = self.available_ports()
        self.env.update(HTML_SHARE_PORT=str(admin), HTML_SHARE_CONTENT_PORT=str(content))
        script_bytes = SCRIPT.read_bytes()
        old_script = self.directory / SCRIPT.name
        old_script.write_bytes(script_bytes + "\n# 旧版のテスト用コメント\n".encode("utf-8"))
        old_script.chmod(0o700)
        old_mtime = SCRIPT.stat().st_mtime_ns - 10**9
        os.utime(old_script, ns=(old_mtime, old_mtime))
        command = [str(old_script), "serve", "--port", str(admin), "--content-port", str(content)]

        with self.running_http_server(command, (admin, content)) as old_server:
            result = self.run_cli("ensure")
            self.assertEqual(result.returncode, 0, result.stderr)
            try:
                old_server.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.fail("ensure が成功した後も旧版サーバーが終了しませんでした")
            status, headers = self.get_response_headers(admin, "/")
            self.assertEqual(status, 200)
            self.assertEqual(headers.get("X-HTML-Share-Version"), hashlib.sha256(script_bytes).hexdigest())

    def test_ensure_leaves_a_newer_server_running(self):
        admin, content = self.available_ports()
        self.env.update(HTML_SHARE_PORT=str(admin), HTML_SHARE_CONTENT_PORT=str(content))
        newer_bytes = SCRIPT.read_bytes() + "\n# 新版のテスト用コメント\n".encode("utf-8")
        newer_script = self.directory / SCRIPT.name
        newer_script.write_bytes(newer_bytes)
        newer_script.chmod(0o700)
        newer_mtime = SCRIPT.stat().st_mtime_ns + 10**9
        os.utime(newer_script, ns=(newer_mtime, newer_mtime))
        command = [str(newer_script), "serve", "--port", str(admin), "--content-port", str(content)]

        with self.running_http_server(command, (admin, content)) as newer_server:
            result = self.run_cli("ensure")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIsNone(newer_server.poll(), "ensure が新版サーバーを終了しました")
            status, headers = self.get_response_headers(admin, "/")
            self.assertEqual(status, 200)
            self.assertEqual(headers.get("X-HTML-Share-Version"), hashlib.sha256(newer_bytes).hexdigest())

    def test_ensure_leaves_an_unrelated_http_server_running(self):
        admin, content = self.available_ports()
        self.env.update(HTML_SHARE_PORT=str(admin), HTML_SHARE_CONTENT_PORT=str(content))
        command = [sys.executable, "-m", "http.server", str(admin), "--bind", "127.0.0.1"]

        with self.running_http_server(command, (admin,)) as other_server:
            result = self.run_cli("ensure")
            self.assertIsNone(other_server.poll(), "ensure が別の HTTP サーバーを終了しました")
            self.assertEqual(self.request(admin, "/")[0], 200)
            self.assertNotEqual(result.returncode, 0, "管理ポートが使用中でも ensure が成功しました")
            self.assertIn(str(admin), result.stderr)

    def test_both_ports_reject_untrusted_host(self):
        view_path = urlsplit(self.publish()).path
        content_path = view_path.replace("/view/", "/p/", 1) + ".html"
        with self.serve() as (admin, content):
            for port, path in [(admin, "/"), (admin, view_path), (content, content_path)]:
                with self.subTest(port=port, path=path):
                    self.assertEqual(self.request(port, path, headers={"Host": f"evil.test:{port}"})[0], 403)
                    with contextlib.closing(http.client.HTTPConnection("127.0.0.1", port, timeout=2)) as client:
                        client.putrequest("GET", path, skip_host=True)
                        client.endheaders()
                        response = client.getresponse()
                        self.assertEqual(response.status, 403)
                        response.read()
            headers = {
                "Host": f"evil.test:{admin}",
                "Origin": f"http://127.0.0.1:{admin}",
                "Content-Type": "application/json",
            }
            body = json.dumps({"project": "misc", "pinned": True})
            self.assertEqual(self.request(admin, "/api/pin", method="POST", headers=headers, body=body)[0], 403)
            self.assertFalse((self.root / ".state.json").exists())

    def get_response_headers(self, port, path):
        with contextlib.closing(http.client.HTTPConnection("127.0.0.1", port, timeout=2)) as client:
            client.request("GET", path)
            response = client.getresponse()
            response.read()
            return response.status, response.headers

    def test_admin_responses_include_script_version(self):
        version = hashlib.sha256(SCRIPT.read_bytes()).hexdigest()
        installed = str(SCRIPT.stat().st_mtime_ns)
        with self.serve() as (admin, _):
            for path, expected in [("/", 200), ("/missing", 404)]:
                with self.subTest(path=path):
                    status, headers = self.get_response_headers(admin, path)
                    self.assertEqual(status, expected)
                    self.assertEqual(headers.get("X-HTML-Share-Version"), version)
                    self.assertEqual(headers.get("X-HTML-Share-Installed"), installed)

    def test_reports_have_opaque_origins_in_direct_and_embedded_views(self):
        view_path = urlsplit(self.publish()).path
        content_path = view_path.replace("/view/", "/p/", 1) + ".html"
        allow = ["allow-scripts", "allow-popups", "allow-forms", "allow-modals"]
        with self.serve() as (admin, content):
            status, headers = self.get_response_headers(content, content_path)
            self.assertEqual(status, 200)
            policy = headers.get("Content-Security-Policy", "").split()
            self.assertEqual(policy[:1], ["sandbox"])
            self.assertCountEqual(policy[1:], allow)
            status, view = self.request(admin, view_path)
            self.assertEqual(status, 200)
            sandbox = re.search(r'<iframe\b[^>]*\bsandbox="([^"]*)"', view)
            self.assertIsNotNone(sandbox)
            self.assertCountEqual(sandbox[1].split(), allow)

    def test_admin_responses_deny_framing(self):
        view_path = urlsplit(self.publish()).path
        with self.serve() as (admin, _):
            for path, expected in [("/", 200), (view_path, 200), ("/missing", 404)]:
                with self.subTest(path=path):
                    status, headers = self.get_response_headers(admin, path)
                    self.assertEqual(status, expected)
                    self.assertEqual(headers.get("X-Frame-Options"), "DENY")
                    self.assertEqual(headers.get("Content-Security-Policy"), "frame-ancestors 'none'")


if __name__ == "__main__":
    unittest.main()
