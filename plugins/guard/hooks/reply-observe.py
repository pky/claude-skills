from datetime import datetime
import json
import os
from pathlib import Path
import re
import sys


FENCE = re.compile(r"^ {0,3}(?:```|~~~)")
ASK_TO_PROCEED = re.compile(
    r"進めてよい|進めていい|進めますか|進めましょうか|よろしいですか|よいですか|"
    r"いいですか|返事をください|返事をくれ|指示をください|どうしますか|"
    r"どちらにしますか|実行してよい|続けてよい|始めてよい"
)
IRREVERSIBLE = re.compile(r"削除|消して|消す|上書き|force|push|マージ|merge|deploy|デプロイ|送信|公開")


def transcript_text(path):
    if not isinstance(path, str) or not path or not Path(path).is_file():
        return ""

    text_by_message = {}
    last_parts = []
    with Path(path).open(encoding="utf-8") as stream:
        for line in stream:
            if not line.strip():
                continue
            entry = json.loads(line)
            if not isinstance(entry, dict) or entry.get("type") != "assistant":
                continue

            last_parts = []
            message = entry.get("message")
            if not isinstance(message, dict):
                continue

            message_id = message.get("id")
            if isinstance(message_id, str) and message_id:
                last_parts = text_by_message.setdefault(message_id, [])

            content = message.get("content")
            if isinstance(content, list):
                for item in content:
                    if isinstance(item, dict) and item.get("type") == "text":
                        value = item.get("text")
                        if isinstance(value, str):
                            last_parts.append(value)

    return "\n".join(last_parts)


def observations(message):
    prose = []
    in_fence = False
    for line in message.splitlines():
        if FENCE.match(line):
            in_fence = not in_fence
        elif not in_fence and line.strip():
            prose.append(line)

    if len(prose) > 5:
        yield {"hook": "reply-long", "lines": len(prose), "head": message[:200]}

    tail = "\n".join(prose[-2:])
    if ASK_TO_PROCEED.search(tail):
        yield {"hook": "ask-to-proceed", "tail": tail[-200:],
               "irreversible": bool(IRREVERSIBLE.search(tail))}


def main():
    payload = json.load(sys.stdin.buffer)
    if not isinstance(payload, dict) or payload.get("stop_hook_active") is True:
        return

    home = os.environ.get("HOME")
    if not home:
        return

    message = payload.get("last_assistant_message")
    if not isinstance(message, str) or not message:
        message = transcript_text(payload.get("transcript_path"))
    records = list(observations(message))
    if not records:
        return

    session = payload.get("session_id")
    cwd = payload.get("cwd")
    common = {
        "time": datetime.now().astimezone().isoformat(timespec="seconds"),
        "session": session if isinstance(session, str) and session else None,
        "cwd": cwd if isinstance(cwd, str) and cwd else None,
    }
    log = Path(home) / ".claude" / "hook-observe.log"
    if log.exists() and not log.is_file():
        return
    lines = "".join(json.dumps({**common, **record}) + "\n" for record in records)
    log.parent.mkdir(parents=True, exist_ok=True)
    with log.open("a", encoding="utf-8") as stream:
        stream.write(lines)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # 入力やログの異常があっても返答を止めない。
        pass
