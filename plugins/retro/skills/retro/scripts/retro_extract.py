#!/usr/bin/env python3
"""会話記録から拒否された操作、繰り返す失敗、訂正候補、自律 merge 率の材料を抽出する。"""

import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import shlex
import sys


CORRECTION_KEYWORDS = (
    "違う", "ちがう", "じゃなく", "ではなく", "しないで", "やめて", "なんで",
    "なぜ", "言った", "言って", "勝手", "戻して", "聞いてない", "ダメ", "だめ",
    "だろ", "だから", "わからない", "わかりにくい", "意味", "いや、", "いや ",
    "というか", "んだが", "んだよ",
)
PULL_REQUEST_URL = re.compile(r"https://github\.com/[\w.-]+/[\w.-]+/pull/[0-9]+\b")


def parse_time(value):
    """ISO 8601 の時刻を比較可能な UTC にそろえる。"""
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def text_content(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            block["text"] for block in content
            if isinstance(block, dict) and block.get("type") == "text"
            and isinstance(block.get("text"), str)
        )
    return ""


def load_merged(path):
    entries = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(entries, list):
        raise ValueError("merge 済み PR の一覧は JSON の配列で指定してください")
    merged = {}
    for index, entry in enumerate(entries, start=1):
        if not isinstance(entry, dict):
            raise ValueError(f"merge 済み PR の一覧の {index} 件目は JSON オブジェクトで指定してください")
        url = entry.get("url")
        closed_at = entry.get("closedAt")
        if not isinstance(url, str) or not isinstance(closed_at, str):
            raise ValueError(f"merge 済み PR の一覧の {index} 件目に url と closedAt が必要です")
        try:
            merged[url] = (parse_time(closed_at), closed_at)
        except (ValueError, OverflowError) as error:
            raise ValueError(f"merge 済み PR の一覧の {index} 件目の closedAt が不正です") from error
    return merged


def reason_head(reason):
    line = next((line for line in reason.splitlines() if line.strip()), "")
    return re.sub(r"\d", "#", line[:80])


def error_head(error):
    skipped_exit_code = False
    for line in error.splitlines():
        if not line.strip():
            continue
        if re.fullmatch(r"Exit code \d+", line.strip()):
            skipped_exit_code = True
            continue
        return reason_head(line)
    return "Exit code #" if skipped_exit_code else ""


def summarize_input(tool, tool_input):
    if isinstance(tool_input, dict) and tool == "Bash":
        summary = tool_input.get("command", "")
    elif isinstance(tool_input, dict) and "file_path" in tool_input:
        summary = tool_input["file_path"]
    else:
        summary = json.dumps(tool_input, ensure_ascii=False, separators=(",", ":"))
    return str(summary)[:150]


def command_key(tool, tool_input):
    if tool != "Bash":
        return tool
    command = tool_input.get("command", "") if isinstance(tool_input, dict) else ""
    if not isinstance(command, str):
        return tool
    try:
        lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|")
        lexer.whitespace_split = True
        tokens = list(lexer)
    except ValueError:
        tokens = command.split()
    while tokens and tokens[0] == "cd" and "&&" in tokens:
        tokens = tokens[tokens.index("&&") + 1:]
    if not tokens:
        return tool
    key = os.path.basename(tokens[0])
    if len(tokens) > 1 and not tokens[1].startswith("-") and tokens[1] not in (
        "&&", "||", ";", "|", "&",
    ):
        key += " " + tokens[1]
    return key


def add_group(groups, key, fields, example):
    if key not in groups:
        groups[key] = dict(fields, count=0, sessions=set(), examples=[])
    group = groups[key]
    group["count"] += 1
    group["sessions"].add(example["session"])
    if len(group["examples"]) < 2:
        group["examples"].append(example)


def finish_groups(groups, head_field, minimum=1):
    result = [dict(group, sessions=len(group["sessions"]))
              for group in groups.values() if group["count"] >= minimum]
    return sorted(result, key=lambda group: (-group["count"], group[head_field]))


def blocked_reason(record, content):
    permission = record.get("permissionDecision")
    if isinstance(permission, dict) and permission.get("decision") == "reject":
        source = permission.get("source")
        if source == "hook":
            source = "hook"
        elif source == "user_reject":
            source = "user"
        elif permission.get("reasonType") == "classifier":
            source = "classifier"
        else:
            source = "rule"
        return source, text_content(content)
    violations = record.get("sandboxViolations")
    if isinstance(violations, list) and violations:
        reason = "\n".join(
            "{} {}:{}".format(item.get("kind", ""), item.get("host", ""),
                             item.get("port", ""))
            for item in violations if isinstance(item, dict)
        )
        return "sandbox", reason
    return None


class Extractor:
    def __init__(self, since, merged=None):
        self.since = since
        self.merged = merged
        self.pr_creations = {}
        self.human_messages = {}
        self.blocked = {}
        self.failures = {}
        self.corrections_total = 0
        self.corrections = []
        self.human_sessions = set()
        self.previous_assistant = {}

    def read_file(self, path, project, subagent):
        # ツール ID はファイルとセッションの中だけで対応付ける。
        calls = {}
        with path.open("rb") as stream:
            for line in stream:
                try:
                    record = json.loads(line.decode("utf-8"))
                except (UnicodeDecodeError, ValueError):
                    continue
                if not isinstance(record, dict):
                    continue
                self.read_record(record, project, subagent, calls)

    def read_record(self, record, project, subagent, calls):
        message = record.get("message")
        if not isinstance(message, dict):
            return
        content = message.get("content")
        session = record.get("sessionId", "")
        if not isinstance(session, str):
            return
        session_key = (project, session)
        origin = record.get("origin")
        human = (
            not subagent and record.get("type") == "user"
            and isinstance(content, str) and not record.get("isMeta")
            and isinstance(origin, dict) and origin.get("kind") == "human"
        )
        # 範囲外の発言も含めて、先に最初の発言を判定する。
        first = human and session_key not in self.human_sessions
        if human:
            self.human_sessions.add(session_key)
        # 範囲外の記録も含めて、本文のある最後の説明を保持する。
        if not subagent and record.get("type") == "assistant" and isinstance(content, list):
            assistant_text = text_content(content)
            if assistant_text:
                self.previous_assistant[session_key] = assistant_text[-200:]
        # 範囲外の呼び出しも、範囲内の結果との対応付けに使う。
        if record.get("type") == "assistant" and isinstance(content, list):
            for block in content:
                if not isinstance(block, dict) or block.get("type") != "tool_use":
                    continue
                tool_id = block.get("id")
                if isinstance(tool_id, str):
                    calls[(session, tool_id)] = block
        timestamp = record.get("timestamp")
        try:
            parsed_time = parse_time(timestamp) if isinstance(timestamp, str) else None
        except (ValueError, OverflowError):
            parsed_time = None
        in_range = parsed_time is None or parsed_time >= self.since
        if (self.merged and human and parsed_time is not None
                and not content.startswith(("<", "/"))):
            self.human_messages.setdefault(session_key, []).append((
                parsed_time, {"timestamp": timestamp, "text": content[:200]},
            ))
        if not in_range and not self.merged:
            return
        metadata = {
            "project": project, "session": session,
            "timestamp": timestamp if parsed_time is not None else None,
        }
        if record.get("type") == "user":
            if isinstance(content, list):
                for block in content:
                    if isinstance(block, dict) and block.get("type") == "tool_result":
                        tool_id = block.get("tool_use_id")
                        call = calls.get((session, tool_id), {}) if isinstance(tool_id, str) else {}
                        if self.merged and parsed_time is not None:
                            self.read_pull_request(block, call, session_key, parsed_time)
                        if in_range:
                            self.read_result(record, block, call, metadata)
            elif human and in_range:
                if first or content.startswith(("<", "/")):
                    return
                self.corrections_total += 1
                if not any(phrase in content for phrase in CORRECTION_KEYWORDS):
                    return
                self.corrections.append(dict(
                    metadata, cwd=record.get("cwd", ""), text=content[:300],
                    prev_assistant=self.previous_assistant.get(session_key, ""),
                ))

    def read_result(self, record, block, call, metadata):
        tool = str(call.get("name", ""))
        tool_input = call.get("input", {})
        example = dict(metadata, input=summarize_input(tool, tool_input))
        blocked = blocked_reason(record, block.get("content"))
        if blocked is not None:
            source, reason = blocked
            head = reason_head(reason)
            add_group(
                self.blocked, (source, tool, head),
                {"source": source, "tool": tool, "reason_head": head},
                dict(example, reason=reason[:200]),
            )
        elif block.get("is_error"):
            error = text_content(block.get("content"))
            head = error_head(error)
            key = command_key(tool, tool_input)
            add_group(
                self.failures, (tool, key, head),
                {"tool": tool, "command_key": key, "error_head": head},
                dict(example, error=error[:200]),
            )

    def read_pull_request(self, block, call, session_key, created_at):
        if call.get("name") != "Bash" or block.get("is_error"):
            return
        tool_input = call.get("input")
        command = tool_input.get("command") if isinstance(tool_input, dict) else None
        if not isinstance(command, str) or "gh pr create" not in command:
            return
        urls = PULL_REQUEST_URL.findall(text_content(block.get("content")))
        if not urls:
            return
        url = urls[-1]
        previous = self.pr_creations.get(url)
        if previous is None or created_at < previous[0]:
            self.pr_creations[url] = (created_at, session_key)

    def pull_requests(self):
        if self.merged is None:
            return None
        for messages in self.human_messages.values():
            messages.sort(key=lambda entry: entry[0])
        previous_creations = {}
        merged_count = 0
        items = []
        for url, (created_at, session_key) in sorted(
            self.pr_creations.items(), key=lambda entry: entry[1][0],
        ):
            # 集計期間外や未マージの PR も、同じセッションの次の PR の起点を決める。
            previous_creation = previous_creations.get(session_key)
            previous_creations[session_key] = created_at
            if created_at < self.since or url not in self.merged:
                continue
            merged_count += 1
            merge_time, merged_at = self.merged[url]
            messages = self.human_messages.get(session_key, ())
            # この PR の作成までに起点の依頼がなければ、前の PR の作成時刻を下限に使う。
            lower_bound = next((
                when for when, _ in messages
                if when <= created_at and (previous_creation is None or when > previous_creation)
            ), previous_creation)
            candidates = [
                message for when, message in messages
                if when <= merge_time and (lower_bound is None or when > lower_bound)
            ]
            if candidates:
                project, session = session_key
                items.append((merge_time, {
                    "url": url, "project": project, "session": session,
                    "merged_at": merged_at, "messages": candidates,
                }))
        items.sort(key=lambda entry: entry[0])
        return {"merged": merged_count, "autonomous": merged_count - len(items),
                "items": [item for _, item in items]}


def select_root(requested):
    candidates = ([Path(requested).expanduser()] if requested is not None else [
        Path.home() / ".claude/projects",
        Path.home() / "mac_home/.claude/projects",
    ])
    errors = []
    for root in candidates:
        try:
            with os.scandir(root) as entries:
                projects = sorted(
                    (Path(entry.path) for entry in entries if entry.is_dir()),
                    key=str,
                )
            return root, projects
        except OSError as error:
            errors.append(str(error))
    raise OSError("対象のルートを一覧できません: " + "; ".join(errors))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--days", "--d", type=int, default=7)
    parser.add_argument("--root")
    parser.add_argument("--now", type=parse_time)
    parser.add_argument("--merged")
    parser.add_argument("--diagnose", action="store_true")
    args = parser.parse_args()
    if args.diagnose and args.merged is not None:
        parser.error("--diagnose と --merged は同時に指定できません")
    now = args.now if args.now is not None else datetime.now(timezone.utc)
    try:
        since = now - timedelta(days=args.days)
    except OverflowError:
        parser.error("--days が日時の範囲を超えています")
    try:
        merged = load_merged(args.merged) if args.merged is not None else None
    except (OSError, ValueError) as error:
        parser.error(f"--merged の一覧を読めません: {error}")
    try:
        root, projects = select_root(args.root)
    except OSError as error:
        print(error, file=sys.stderr)
        return 2
    extractor = Extractor(since, merged)
    counts = [0, 0]
    for project in projects:
        for subagent, pattern in ((False, "*.jsonl"), (True, "*/subagents/*.jsonl")):
            for path in sorted(project.glob(pattern)):
                try:
                    if not path.is_file() or path.stat().st_mtime < since.timestamp():
                        continue
                    extractor.read_file(path, project.name, subagent)
                    counts[subagent] += 1
                except OSError as error:
                    print("会話記録を読めません: {}: {}".format(path, error), file=sys.stderr)
    result = {
        "since": since.isoformat().replace("+00:00", "Z"),
        "root": str(root), "files": counts[0], "subagent_files": counts[1],
        "blocked": finish_groups(extractor.blocked, "reason_head"),
        "failures": finish_groups(extractor.failures, "error_head", minimum=2),
        "corrections_total": extractor.corrections_total,
        "corrections": sorted(
            extractor.corrections,
            key=lambda item: parse_time(item["timestamp"]) if item["timestamp"]
            else datetime.min.replace(tzinfo=timezone.utc),
        ),
        "pull_requests": extractor.pull_requests(),
    }
    if args.diagnose:
        result = {
            key: result[key]
            for key in ("since", "root", "files", "subagent_files", "corrections_total", "corrections")
        }
        result["corrections"] = [
            {
                "project": item["project"], "cwd": item["cwd"],
                "timestamp": item["timestamp"], "text": item["text"][:150],
            }
            for item in result["corrections"]
        ]
    output = json.dumps(result, ensure_ascii=False, indent=1)
    print(output.encode("utf-8", errors="backslashreplace").decode("utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
