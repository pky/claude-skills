#!/usr/bin/env python3
"""Claude Code と Codex の会話記録からコンテキストとロール別の使用量を集計する。"""

import argparse
from bisect import bisect_right
from datetime import datetime, timedelta, timezone
import errno
import json
import os
from pathlib import Path
import re
from statistics import median


ROLES = ("test", "implementation", "review", "other")
ROLE_DECLARATION = re.compile(
    r"\b(?:role:|you are\b|you're\b)[^.。;；\r\n]{0,60}?\b(test writer|test author|implementer|reviewer)\b"
    r"|あなたは[^.。;；\r\n]{0,80}?(テスト作成担当|テスト作成者|実装担当|実装者|レビュアー|レビュー担当)"
    r"|\b(tests only|implementation only)\b",
    re.IGNORECASE | re.ASCII,
)
ROLE_BY_DECLARATION = {
    "test writer": "test", "test author": "test", "tests only": "test",
    "テスト作成担当": "test", "テスト作成者": "test",
    "implementer": "implementation", "implementation only": "implementation",
    "実装担当": "implementation", "実装者": "implementation",
    "reviewer": "review", "レビュアー": "review", "レビュー担当": "review",
}
MARKDOWN_PATH = re.compile(r"[\w./~-]+\.md\b(?![/.-]\w)", re.IGNORECASE)
ROLE_PARTS = (
    ("review", {"review", "reviewer", "audit"}),
    ("test", {"test", "tests", "red", "e2e"}),
    ("implementation", {"impl", "implement", "implementation", "green", "fix"}),
)
BUCKET_LABELS = ("0-50k", "50k-100k", "100k-200k", "200k-400k", "400k+")
BUCKET_LIMITS = (50_000, 100_000, 200_000, 400_000)
CLAUDE_CONTEXT_FIELDS = (
    "input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens",
)


def parse_time(value):
    """ISO 8601 を読み、タイムゾーンの省略時は UTC とする。"""
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def role_in_name(name):
    """名前の各語からロールを判定する。"""
    parts = {re.sub(r"[0-9]+$", "", part) for part in re.split(r"[_-]", name.lower())}
    if "fixes" in parts:
        parts.add("fix")
    if "fix" in parts and parts & {"review", "reviewer"}:
        return "implementation"
    for role, keywords in ROLE_PARTS:
        if parts & keywords:
            return role
    return None


def role_of(agent_path: str, text: str) -> str:
    """最初の指示とエージェント名から Codex セッションの担当を判定する。"""
    if text.lstrip().startswith("Review the code changes against"):
        return "review"
    declaration = ROLE_DECLARATION.search(text)
    if declaration:
        english, japanese, directive = declaration.groups()
        return ROLE_BY_DECLARATION[(english or japanese or directive).lower()]
    role = role_in_name(agent_path.rstrip("/").rsplit("/", 1)[-1])
    if role:
        return role
    for match in MARKDOWN_PATH.finditer(text):
        basename = match.group().rsplit("/", 1)[-1]
        role = role_in_name(basename[:-3])
        if role:
            return role
    text = text.lower()
    if re.search(r"\bfix\b", text) or any(keyword in text for keyword in (
        "implement", "を実装", "review feedback", "review comments", "レビュー指摘",
    )):
        return "implementation"
    if "review" in text or "レビュー" in text:
        return "review"
    return "other"


def mapping(value):
    return value if isinstance(value, dict) else {}


def token_count(value):
    return value if type(value) is int and value >= 0 else 0


def select_root(candidates):
    """一覧できる最初のルートを選び、すべて未作成なら空集計にする。"""
    errors = []
    for root in candidates:
        try:
            with os.scandir(root) as entries:
                next(entries, None)
        except OSError as error:
            errors.append(error)
        else:
            return root
    if any(not isinstance(error, FileNotFoundError) for error in errors):
        raise OSError("対象のルートを一覧できません。" + " / ".join(map(str, errors)))
    return None


def check_entry_type(check, **kwargs):
    """リンクの循環や参照先の欠落を種類の不一致として扱う。"""
    try:
        return check(**kwargs)
    except OSError as error:
        if isinstance(error, FileNotFoundError) or error.errno in (errno.ELOOP, errno.ENOTDIR):
            return False
        raise


def session_paths(root, *, project_layout=False):
    """Claude はプロジェクト直下、Codex は全階層から記録を集める。"""
    if root is None:
        return ()
    paths = []
    pending = [(root, True)]
    while pending:
        directory, is_root = pending.pop()
        read_logs = not project_layout or not is_root
        descend = not project_layout or is_root
        try:
            with os.scandir(directory) as entries:
                for entry in entries:
                    matches_log_name = read_logs and os.path.normcase(entry.name).endswith(".jsonl")
                    if matches_log_name and check_entry_type(entry.is_file):
                        paths.append(Path(entry.path))
                    elif descend and check_entry_type(entry.is_dir, follow_symlinks=project_layout):
                        pending.append((entry.path, False))
        except FileNotFoundError:
            continue
    return sorted(paths)


def records(path):
    """読み取れる JSON オブジェクトを順に返す。"""
    with path.open("rb") as stream:
        for line in stream:
            try:
                record = json.loads(line.decode("utf-8"))
            except (ValueError, RecursionError):
                continue
            if isinstance(record, dict):
                yield record


def record_time(record):
    timestamp = record.get("timestamp")
    if isinstance(timestamp, str):
        try:
            return parse_time(timestamp)
        except ValueError:
            pass
    return None


class Distribution:
    """リクエストごとのコンテキスト分布とセッションごとの件数を保持する。"""

    def __init__(self):
        self.buckets = [dict(range=label, requests=0, tokens=0) for label in BUCKET_LABELS]
        self.max_context = 0
        self.compactions = 0
        self.session_requests = []

    def add_request(self, context, tokens):
        bucket = self.buckets[bisect_right(BUCKET_LIMITS, context)]
        bucket["requests"] += 1
        bucket["tokens"] += tokens
        self.max_context = max(self.max_context, context)

    def as_dict(self):
        requests = sum(bucket["requests"] for bucket in self.buckets)
        tokens = sum(bucket["tokens"] for bucket in self.buckets)
        over_200k = sum(bucket["tokens"] for bucket in self.buckets[3:])
        over_100k = self.buckets[2]["tokens"] + over_200k
        return dict(
            sessions=len(self.session_requests), requests=requests, tokens=tokens,
            compactions=self.compactions, max_context=self.max_context,
            median_requests_per_session=median(self.session_requests) if self.session_requests else None,
            buckets=self.buckets,
            over_100k_token_share=over_100k / tokens if tokens else None,
            over_200k_token_share=over_200k / tokens if tokens else None,
        )


def claude_request(record):
    if record.get("type") != "assistant":
        return None
    message = mapping(record.get("message"))
    usage = message.get("usage")
    model = message.get("model")
    if not isinstance(usage, dict) or not isinstance(model, str) or model == "<synthetic>":
        return None
    timestamp = record_time(record)
    if timestamp is None:
        return None
    return message.get("id"), model, usage, timestamp


def summarize_claude(root, since, until):
    dist = Distribution()
    seen = set()
    for path in session_paths(root, project_layout=True):
        requests = 0
        for record in records(path):
            if record.get("type") == "system" and record.get("subtype") == "compact_boundary":
                timestamp = record_time(record)
                if timestamp is not None and since <= timestamp < until:
                    dist.compactions += 1
            request = claude_request(record)
            if request is None:
                continue
            message_id, _, usage, timestamp = request
            if isinstance(message_id, str):
                if message_id in seen:
                    continue
                # 初出が集計期間外でも、他のファイルに複製されたメッセージを除く。
                seen.add(message_id)
            if since <= timestamp < until:
                context = sum(token_count(usage.get(field)) for field in CLAUDE_CONTEXT_FIELDS)
                dist.add_request(context, context + token_count(usage.get("output_tokens")))
                requests += 1
        if requests:
            dist.session_requests.append(requests)
    return dist.as_dict()


def summarize_claude_cache(root, since, until):
    writes_by_id = {}
    best_reads_by_id = {}
    write_tokens = read_tokens = read_from_writes = 0
    for path in session_paths(root, project_layout=True):
        requests = []
        file_ids = set()
        for record in records(path):
            request = claude_request(record)
            if request is None:
                continue
            message_id, model, usage, timestamp = request
            if not isinstance(message_id, str):
                message_id = None
            if message_id in file_ids:
                continue

            written = token_count(usage.get("cache_creation_input_tokens"))
            read = token_count(usage.get("cache_read_input_tokens"))
            counted = message_id not in writes_by_id and since <= timestamp < until
            if message_id is not None:
                file_ids.add(message_id)
                # 期間外の初出も記録し、別ファイルにある複製の集計を防ぐ。
                writes_by_id.setdefault(message_id, written if counted else 0)
            if counted:
                write_tokens += written
                read_tokens += read
            requests.append((message_id, model, written, read, counted))

        next_reads = {}
        for message_id, model, written, read, counted in reversed(requests):
            read_part = min(written, max(0, next_reads.get(model, read) - read))
            next_reads[model] = read
            if not read_part:
                continue
            if message_id is None:
                if counted:
                    read_from_writes += read_part
            elif writes_by_id[message_id]:
                best_reads_by_id[message_id] = max(best_reads_by_id.get(message_id, 0), read_part)

    read_from_writes += sum(
        min(writes_by_id[message_id], read_part)
        for message_id, read_part in best_reads_by_id.items()
    )
    unread_write_tokens = write_tokens - read_from_writes
    return dict(
        write_tokens=write_tokens, read_tokens=read_tokens,
        unread_write_tokens=unread_write_tokens,
        unread_write_share=unread_write_tokens / write_tokens if write_tokens else None,
    )


def codex_agent_path(payload):
    source = mapping(payload.get("source"))
    spawn = mapping(mapping(source.get("subagent")).get("thread_spawn"))
    path = spawn.get("agent_path")
    return path if isinstance(path, str) else ""


def summarize_codex_session(path, since, until, dist, roles):
    agent_path = ""
    instruction = None
    previous_total = None
    requests = tokens = uncached_input = output = 0
    for record in records(path):
        kind = record.get("type")
        payload = mapping(record.get("payload"))
        if kind == "session_meta":
            agent_path = codex_agent_path(payload)
        event = payload.get("type") if kind == "event_msg" else None
        if event == "user_message" and instruction is None:
            message = payload.get("message")
            instruction = message if isinstance(message, str) else ""
        # 同じ圧縮の通知イベントが併記されるため、圧縮の本体だけを数える。
        if kind == "compacted":
            timestamp = record_time(record)
            if timestamp is not None and since <= timestamp < until:
                dist.compactions += 1
        if event != "token_count" or not isinstance(payload.get("info"), dict):
            continue
        info = payload["info"]
        cumulative = mapping(info.get("total_token_usage")).get("total_tokens")
        cumulative = cumulative if type(cumulative) is int else None
        duplicate = cumulative is not None and cumulative == previous_total
        # 期間と入力量の条件にかかわらず、直前の累計値と比較する。
        previous_total = cumulative
        if duplicate:
            continue
        usage = mapping(info.get("last_token_usage"))
        context = token_count(usage.get("input_tokens"))
        if not context:
            continue
        timestamp = record_time(record)
        if timestamp is None or not since <= timestamp < until:
            continue

        output_tokens = token_count(usage.get("output_tokens"))
        request_tokens = usage.get("total_tokens")
        if type(request_tokens) is not int:
            request_tokens = context + output_tokens
        dist.add_request(context, request_tokens)
        requests += 1
        tokens += request_tokens
        uncached_input += max(0, context - token_count(usage.get("cached_input_tokens")))
        output += output_tokens

    if requests:
        dist.session_requests.append(requests)
        row = roles[role_of(agent_path, instruction or "")]
        row["sessions"] += 1
        row["tokens"] += tokens
        row["uncached_input_tokens"] += uncached_input
        row["output_tokens"] += output


def summarize_codex(root, since, until):
    dist = Distribution()
    roles = {
        role: dict(role=role, sessions=0, tokens=0, uncached_input_tokens=0, output_tokens=0)
        for role in ROLES
    }
    for path in session_paths(root):
        summarize_codex_session(path, since, until, dist, roles)
    return list(roles.values()), dist.as_dict()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--days", type=int, default=7, help="集計の対象日数（既定は 7 日）")
    parser.add_argument("--since", help="集計の開始時刻（ISO 8601）")
    parser.add_argument("--until", help="集計の終了時刻（ISO 8601）")
    parser.add_argument("--cache", action="store_true", help="Claude のキャッシュ利用量を集計する")
    parser.add_argument("--claude-root", type=Path)
    parser.add_argument("--codex-root", type=Path, default="~/.codex/sessions")
    args = parser.parse_args()

    now = datetime.now(timezone.utc)
    try:
        since = parse_time(args.since) if args.since is not None else now - timedelta(days=args.days)
        until = parse_time(args.until) if args.until is not None else now
    except (ValueError, OverflowError):
        parser.error("--since、--until には ISO 8601 の時刻、--days には扱える範囲の日数を指定してください")

    try:
        if args.claude_root is None:
            user_directory = Path.home()
            claude_candidates = [
                user_directory / ".claude/projects",
                user_directory / "mac_home/.claude/projects",
            ]
        else:
            claude_candidates = [args.claude_root.expanduser()]
        claude_root = select_root(claude_candidates)
        codex_root = select_root([args.codex_root.expanduser()])
        claude = summarize_claude(claude_root, since, until)
        roles, codex = summarize_codex(codex_root, since, until)
        result = dict(
            since=since.isoformat(), until=until.isoformat(), codex_roles=roles,
            context=dict(claude_main=claude, codex=codex),
        )
        if args.cache:
            result["cache"] = dict(claude_main=summarize_claude_cache(claude_root, since, until))
    except OSError as error:
        parser.error(f"会話記録を読み込めません（{error}）")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
